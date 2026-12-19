"""Normalize a small subset of Python control flow. Parsing only; never imports source."""
import ast


def python_flow(text, tree=None):
    try:
        tree = tree or ast.parse(text)
    except (SyntaxError, RecursionError, ValueError):
        return None

    lines = text.split('\n')
    encoded = [line.encode('utf-8') for line in lines]
    remaining = 1800
    owner = None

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

    def call_name(f):
        if isinstance(f,ast.Name):
            return f.id
        if isinstance(f,ast.Attribute):
            prefix=call_name(f.value)
            if prefix:
                if owner and prefix in ('self','cls'):prefix=owner
                return prefix+'.'+f.attr
        return ''

    def normalize(body, depth=0):
        nonlocal remaining
        out = []
        for n in body:
            if remaining <= 0 or depth >= 12:
                out.append(unit(n, 'opaque', '其余代码未展开'))
                break
            remaining -= 1
            if isinstance(n, ast.Expr) and isinstance(n.value,ast.Constant) and isinstance(n.value.value,str):
                continue
            if isinstance(n,ast.Try) and len(n.handlers)==1 and not n.orelse and not n.finalbody:
                handler=n.handlers[0]
                out.append(unit(n,'try','尝试执行 / 捕获 '+(expr(handler.type) if handler.type else '异常'),
                                yes=normalize(n.body,depth+1),no=normalize(handler.body,depth+1)))
            elif isinstance(n, ast.If):
                out.append(unit(n, 'if', expr(n.test)+'？', yes=normalize(n.body, depth+1), no=normalize(n.orelse, depth+1)))
            elif isinstance(n, (ast.For, ast.AsyncFor, ast.While)) and not n.orelse:
                label = expr(n.test)+'？' if isinstance(n, ast.While) else '还有下一项？'
                out.append(unit(n, 'loop', label, yes=normalize(n.body, depth+1)))
            elif isinstance(n, (ast.Return, ast.Raise, ast.Break, ast.Continue)):
                value=getattr(n,'exc',None) or getattr(n,'value',None)
                if isinstance(value,ast.Call) and isinstance(value.func,ast.Name) and value.func.id in ('SystemExit','exit') and value.args:
                    value=value.args[0]
                elif isinstance(n,ast.Raise):
                    value=None
                if isinstance(value,ast.Call):
                    called=call_name(value.func)
                    if called:
                        out.append(unit(value,'call','调用 '+called.split('.')[-1]+'()',target=called))
                out.append(unit(n, type(n).__name__.lower()))
                break
            elif isinstance(getattr(n, 'value', None), ast.Call) and isinstance(n, (ast.Expr, ast.Assign, ast.AnnAssign)):
                f=n.value.func
                target=call_name(f)
                out.append(unit(n,'call','调用 '+target.split('.')[-1]+'()' if target else '',target=target))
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
        if isinstance(n, (ast.FunctionDef,ast.AsyncFunctionDef)):
            functions.append(dict(name=n.name, line=n.lineno, end=n.end_lineno, body=normalize(n.body)))
    # Module statements include the entry guard and executable statements, not the bodies of definitions.
    top = [n for n in tree.body if not isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))]
    script=normalize(top)
    for cls in tree.body:
        if not isinstance(cls,ast.ClassDef):
            continue
        owner=cls.name
        for method in cls.body:
            if isinstance(method,(ast.FunctionDef,ast.AsyncFunctionDef)):
                functions.append(dict(name=owner+'.'+method.name,line=method.lineno,end=method.end_lineno,body=normalize(method.body)))
    return dict(functions=functions, imports=imports, script=script, window=window_bindings(tree))


def window_bindings(tree):
    """Collect registrations, not a claim about which events fire at runtime."""
    if not any((isinstance(n, ast.ImportFrom) and (n.module or '').split('.')[0]=='tkinter')
               or (isinstance(n,ast.Import) and any(a.name.split('.')[0]=='tkinter' for a in n.names))
               for n in tree.body):
        return None

    def name(n):
        if isinstance(n,ast.Name):
            return n.id
        if isinstance(n,ast.Attribute):
            return n.attr
        return ''

    def literal(n):
        return str(n.value)[:60] if isinstance(n,ast.Constant) and isinstance(n.value,(str,int)) else ''

    def ref(n,owner):
        if isinstance(n,ast.Lambda):
            n=n.body.func if isinstance(n.body,ast.Call) else None
        if isinstance(n,ast.Name):
            return n.id
        if isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name):
            if n.value.id in ('self','cls') and owner:
                return owner+'.'+n.attr
            return n.value.id+'.'+n.attr
        return ''

    def get(call,key,pos):
        return next((k.value for k in call.keywords if k.arg==key),
                    call.args[pos] if 0<=pos<len(call.args) else None)

    classes={n.name for n in tree.body if isinstance(n,ast.ClassDef)}
    # Some apps wrap Button(..., command=cb) in a helper. Trace the forwarded
    # parameter back to its position at each call site, including bound methods.
    factories={}
    contexts=[('',tree)]+[(n.name,n) for n in tree.body if isinstance(n,ast.ClassDef)]
    for owner,scope in contexts:
        for fn in scope.body:
            if not isinstance(fn,ast.FunctionDef):
                continue
            params=[a.arg for a in fn.args.posonlyargs+fn.args.args]
            if owner and params and params[0] in ('self','cls'):
                params=params[1:]
            for call in (n for n in ast.walk(fn) if isinstance(n,ast.Call)):
                kw={k.arg:k.value for k in call.keywords}
                cb=kw.get('command')
                if not isinstance(cb,ast.Name) or cb.id not in params:
                    continue
                label=kw.get('text')
                label=label.id if isinstance(label,ast.Name) else 'text'
                factories[(owner,fn.name)]=(cb.id,params.index(cb.id),label,params.index(label) if label in params else -1)
                break

    # A Tk Label immediately preceding an OptionMenu often names the variable.
    captions={}
    last_label={}
    events,loops,builds=[],[],[]
    pending=[(tree,'','')]
    while pending:
        n,owner,scope=pending.pop()
        if isinstance(n,ast.ClassDef):
            owner=n.name
        if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)):
            scope=(owner+'.' if owner else '')+n.name
        pending.extend((child,owner,scope) for child in reversed(list(ast.iter_child_nodes(n))))
        if not isinstance(n,ast.Call):
            continue
        key=name(n.func)
        if key=='Label':
            last_label[scope]=(n.lineno,literal(get(n,'text',-1)).strip(' ：:'))
        if key=='OptionMenu' and scope in last_label:
            at,caption=last_label[scope]
            if n.lineno-at<10 and caption:
                captions[ref(get(n,'variable',1),owner)]=caption
        if key=='mainloop':
            loops.append(dict(line=n.lineno,scope=scope))
        if key in classes:
            builds.append(dict(line=n.lineno,scope=scope,name=key))
        cb=None
        label=''
        kind='button'
        factory=factories.get((owner,key)) or factories.get(('',key))
        if factory:
            param,pos,caption,at=factory
            cb=get(n,param,pos)
            label=literal(get(n,caption,at))
        elif key in ('protocol','bind','bind_all','trace_add','trace','after','after_idle','bind_class'):
            pos=0 if key=='after_idle' else 2 if key=='bind_class' else 1
            cb=get(n,'func',pos)
            detail=literal(get(n,'sequence',pos-1))
            if key=='protocol':
                kind='window'
                label='关闭窗口' if detail=='WM_DELETE_WINDOW' else detail
            elif key in ('after','after_idle'):
                kind='timer'
                label='延时 '+detail+' ms' if detail.isdigit() else '定时回调'
            elif key in ('trace','trace_add'):
                kind='change'
                variable=n.func.value if isinstance(n.func,ast.Attribute) else None
                caption=captions.get(ref(variable,owner))
                label='选择'+caption if caption else name(variable)+' 变量变化'
            else:
                kind='binding'
                label=detail
        else:
            cb=get(n,'command',-1)
            label=literal(get(n,'text',-1)) or literal(get(n,'label',-1))
        target=ref(cb,owner)
        if not target or len(events)>=100:
            continue
        if (owner,scope.split('.')[-1]) in factories and isinstance(cb,ast.Name):
            continue
        events.append(dict(line=n.lineno,scope=scope,target=target,kind=kind,label=label or target.split('.')[-1]))
    return dict(events=sorted(events,key=lambda e:e['line']),loops=loops,builds=builds)
