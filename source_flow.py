"""Normalize a small subset of Python control flow. Parsing only; never imports source."""
import ast


def python_flow(text):
    try:
        tree = ast.parse(text)
    except (SyntaxError, RecursionError, ValueError):
        return None

    lines = text.split('\n')
    encoded = [line.encode('utf-8') for line in lines]
    remaining = 550

    def code(n):
        # AST columns are UTF-8 offsets.
        return encoded[n.lineno-1][n.col_offset:].decode('utf-8').strip()

    def expr(n):
        a,b=n.lineno-1,n.end_lineno-1
        if a==b:
            raw=encoded[a][n.col_offset:n.end_col_offset]
            return raw[:600].decode('utf-8',errors='ignore')[:200]
        first=encoded[a][n.col_offset:].decode('utf-8')
        return first[:140].rstrip()+' …'

    def unit(n, kind, title='', **extra):
        return dict(line=n.lineno, kind=kind, title=title or code(n)[:160], **extra)

    def normalize(body, depth=0):
        nonlocal remaining
        out = []
        for n in body:
            if remaining <= 0 or depth >= 12:
                out.append(unit(n, 'opaque', '其余代码未展开'))
                break
            remaining -= 1
            if isinstance(n, ast.If):
                out.append(unit(n, 'if', expr(n.test)+'？', yes=normalize(n.body, depth+1), no=normalize(n.orelse, depth+1)))
            elif isinstance(n, (ast.For, ast.While)) and not n.orelse:
                label = expr(n.test)+'？' if isinstance(n, ast.While) else '还有下一项？'
                out.append(unit(n, 'loop', label, yes=normalize(n.body, depth+1)))
            elif isinstance(n, (ast.Return, ast.Raise, ast.Break, ast.Continue)):
                out.append(unit(n, type(n).__name__.lower()))
                break
            elif isinstance(getattr(n, 'value', None), ast.Call) and isinstance(n, (ast.Expr, ast.Assign, ast.AnnAssign)):
                f=n.value.func
                target=f.id if isinstance(f, ast.Name) else f.value.id+'.'+f.attr if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) else ''
                out.append(unit(n, 'call', '调用 '+target+'()' if target else '', target=target))
            elif isinstance(n, (ast.Try, ast.With, ast.AsyncWith, ast.AsyncFor)) or type(n).__name__ in ('TryStar', 'Match'):
                out.append(unit(n, 'opaque', '复杂控制流未展开'))
                break
            else:
                out.append(unit(n, 'step'))
        return out

    functions, imports = [], []
    for n in tree.body:
        if isinstance(n, ast.ImportFrom):
            imports.extend(dict(name=item.asname or item.name, module=n.module or '', member=item.name, level=n.level) for item in n.names if item.name!='*')
        elif isinstance(n, ast.Import):
            imports.extend(dict(name=item.asname or item.name.split('.')[0], module=item.name if item.asname else item.name.split('.')[0], member='', level=0) for item in n.names)
        if isinstance(n, ast.FunctionDef):
            functions.append(dict(name=n.name, line=n.lineno, end=n.end_lineno, body=normalize(n.body)))
    # Module statements include the entry guard and executable statements, not the bodies of definitions.
    top = [n for n in tree.body if not isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))]
    return dict(functions=functions, imports=imports, script=normalize(top))
