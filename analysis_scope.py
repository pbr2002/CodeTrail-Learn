"""Local batch planning and conservative invalidation. Never load project code."""
import ast
import json
from pathlib import PurePosixPath

from atlas import digest

BATCH_FILES = 5
BATCH_ROWS = 120
BATCH_BYTES = 6400
DYNAMIC_MODULES = {'importlib', 'pkgutil', 'runpy'}
DYNAMIC_CALLS = {'__import__', 'import_module', 'exec_module', 'spec_from_file_location',
                 'run_path', 'run_module', 'exec', 'eval'}


def wire_size(value):
    return len(json.dumps(value,ensure_ascii=False,separators=(',',':')).encode())


def fits(files):
    return (len(files)<=BATCH_FILES and sum(len(f['rows']) for f in files)<=BATCH_ROWS
            and wire_size(files)<=BATCH_BYTES)


def file_parts(file):
    if fits([file]):
        yield file
        return
    rows=[]
    for line in (row for row in file['rows'] if row[1].strip()):
        if rows and not fits([dict(path=file['path'],rows=rows+[line])]):
            yield dict(path=file['path'],rows=rows)
            rows=[]
        rows.append(line)
    if rows:yield dict(path=file['path'],rows=rows)


def batches(files,deps):
    """Keep strongly related files together where the request budget allows."""
    if fits(files):return [(files,'')]
    by_path={f['path']:f for f in files}
    order={f['path']:i for i,f in enumerate(files)}
    adjacent={p:set() for p in order}
    for src in order:
        for dst in deps.get(src,[]):
            if dst in order:
                adjacent[src].add(dst)
                adjacent[dst].add(src)
    separate={}
    components=[]
    seen=set()
    # Stable membership and ordering within a group, independent of line counts.
    def entry(path):
        return (PurePosixPath(path).stem not in ('main','app','index','server','__main__'),path)
    for p in sorted(order,key=entry):
        if p in seen:continue
        if not adjacent[p]:
            separate.setdefault(str(PurePosixPath(p).parent),[]).append(p)
            continue
        component=[p]
        seen.add(p)
        for src in component:
            for dst in sorted(adjacent[src],key=lambda n:(PurePosixPath(n).parent!=PurePosixPath(src).parent,*entry(n))):
                if dst not in seen:
                    seen.add(dst)
                    component.append(dst)
        components.append(component)
    # Do not pay one request per directory for stray, unrelated single files.
    # They still receive distinct architecture nodes and source coordinates.
    isolated=[rows[0] for rows in separate.values() if len(rows)==1]
    directory_groups=[rows for rows in separate.values() if len(rows)>1]
    result=[]
    for component in components+directory_groups+([isolated] if isolated else []):
        group=[]
        for path in component:
            for part in file_parts(by_path[path]):
                if group and (any(f['path']==path for f in group) or not fits(group+[part])):
                    result.append(group)
                    group=[]
                group.append(part)
        if group:result.append(group)
    result.sort(key=lambda group:min(order[f['path']] for f in group))
    def title(group):
        paths=[PurePosixPath(f['path']) for f in group]
        parent=paths[0].parent
        return str(parent) if len(paths)>1 and parent.name and all(p.parent==parent for p in paths) else paths[0].name
    return [(group,title(group)) for group in result]


def dependency_context(scan,files):
    """Precise reuse for provable Python imports; otherwise bind to the revision."""
    indexed={f['path']:f for f in scan['files']}
    deps={p:set(row) for p,row in scan['atlas']['deps'].items()}
    selected=[f['path'] for f in files]
    by_module={}
    suffixes=set()
    for p in indexed:
        if not p.endswith('.py'):continue
        parts=PurePosixPath(p).with_suffix('').parts
        key=parts[:-1] if parts[-1]=='__init__' else parts
        if not key:continue
        by_module.setdefault(key,set()).add(p)
        suffixes.update(key[i:] for i in range(len(key)))
    coverage=scan['coverage']
    uncertain=any(coverage.get(k) for k in ('more','scanLimited','protected','unreadable'))
    seen=set()
    pending=selected[:]
    def imports(node,folder):
        relative=isinstance(node,ast.ImportFrom) and node.level
        roots=[folder[:len(folder)-relative+1]] if relative else list(dict.fromkeys(
            [folder[:i] for i in range(len(folder),-1,-1)]+[('src',)]))
        if relative and relative>len(folder):return set(),True
        if isinstance(node,ast.Import):
            names=[tuple(a.name.split('.')) for a in node.names]
            base=[]
        else:
            mod=tuple(node.module.split('.')) if node.module else ()
            names=[mod+(a.name,) for a in node.names if a.name!='*']
            base=[mod] if mod else []
        matched=set()
        uncertain=False
        for name in base+names:
            if name and not relative and name[0] in DYNAMIC_MODULES:
                uncertain=True
            found=set().union(*(by_module.get(r+name,set()) for r in roots))
            if len(found)>1 or (not found and name in suffixes):
                uncertain=True
            if not found:continue
            matched.update(found)
            for root in roots:
                if root+name not in by_module:continue
                for i in range(1,len(name)):
                    matched.update(p for p in by_module.get(root+name[:i],()) if p.endswith('/__init__.py'))
        return matched,uncertain or bool(relative and not matched)

    for path in pending:
        if path in seen:continue
        seen.add(path)
        f=indexed[path]
        if f['meta']['parser']!='AST' or not path.endswith('.py'):
            uncertain=True
        else:
            try:
                tree=ast.parse(f['text'])
            except (ValueError,SyntaxError,RecursionError):
                uncertain=True
            else:
                folder=PurePosixPath(path).parent.parts
                for i in range(1,len(folder)+1):
                    deps[path].update(p for p in by_module.get(folder[:i],())
                                      if p!=path and p.endswith('/__init__.py'))
                for node in ast.walk(tree):
                    if isinstance(node,(ast.Import,ast.ImportFrom)):
                        found,ambiguous=imports(node,folder)
                        deps[path].update(found-{path})
                        uncertain=uncertain or ambiguous
                    elif isinstance(node,ast.Call):
                        fn=node.func
                        if (isinstance(fn,ast.Name) and fn.id in DYNAMIC_CALLS or
                                isinstance(fn,ast.Attribute) and fn.attr in DYNAMIC_CALLS):
                            uncertain=True
        pending.extend(sorted(deps[path]-seen))
    revision=scan['atlas']['revision']
    fingerprints={}
    for f in files:
        path=f['path']
        if uncertain:
            inputs=revision
        else:
            seen=set()
            todo=[path]
            while todo:
                p=todo.pop()
                if p in seen:continue
                seen.add(p)
                todo.extend(deps[p]-seen)
            inputs=[(p,indexed[p]['sha']) for p in sorted(seen)]
        fingerprints[path]=digest([inputs,f])
    return {p:sorted(row) for p,row in deps.items()},fingerprints,uncertain
