"""One saved Python function's static impact. Never imports or runs project code."""
import ast
import builtins
from collections import defaultdict
from pathlib import PurePosixPath


FUNCTIONS = (ast.FunctionDef,ast.AsyncFunctionDef)
SCOPES = FUNCTIONS+(ast.ClassDef,ast.Lambda,ast.ListComp,ast.SetComp,ast.DictComp,ast.GeneratorExp)
WRITES = {'save','to_excel','to_csv','write_text','write_bytes','writerow','writerows'}
READS = {'read_excel','read_csv','read_text','read_bytes','load_workbook'}


def walk(body):
    todo=list(reversed(body))
    while todo:
        n=todo.pop()
        yield n
        if not isinstance(n,SCOPES):todo.extend(reversed(list(ast.iter_child_nodes(n))))


def ref(n):
    if isinstance(n,ast.Name):return n.id
    if isinstance(n,ast.Attribute):
        prefix=ref(n.value)
        if prefix:return prefix+'.'+n.attr
    return ''


def last(name):
    return name.rsplit('.',1)[-1]


def args(node):
    a=node.args
    return [*a.posonlyargs,*a.args,*a.kwonlyargs,*([a.vararg] if a.vararg else []),
            *([a.kwarg] if a.kwarg else [])]


def bindings(body,params=()):
    result=defaultdict(list)
    for a in params:result[a.arg].append(('argument',a))
    for n in walk(body):
        if isinstance(n,FUNCTIONS):result[n.name].append(('function',n))
        elif isinstance(n,ast.ClassDef):result[n.name].append(('other',n))
        elif isinstance(n,ast.Name) and isinstance(n.ctx,(ast.Store,ast.Del)):
            result[n.id].append(('other',n))
        elif isinstance(n,(ast.Global,ast.Nonlocal)):
            for name in n.names:result[name].append(('other',n))
        elif isinstance(n,ast.ExceptHandler) and n.name:result[n.name].append(('other',n))
        elif isinstance(n,ast.Import):
            for a in n.names:
                name=a.asname or a.name.split('.')[0]
                result[name].append(('module',(tuple((a.name if a.asname else name).split('.')),0)))
        elif isinstance(n,ast.ImportFrom):
            for a in n.names:
                result[a.asname or a.name].append(('member',(tuple((n.module or '').split('.')) if n.module else (),
                                                            n.level,a.name)))
    return result


def one(mapping,key):
    rows=mapping.get(key,[])
    return rows[0] if len(rows)==1 else ('unknown',None)


def impact_definitions(tree,scope):
    """The exact definition kinds the impact report can describe."""
    for n in tree.body:
        if isinstance(n,FUNCTIONS):
            yield n,''
        elif isinstance(n,ast.ClassDef) and one(scope,n.name)==('other',n):
            class_scope=bindings(n.body)
            for m in n.body:
                if isinstance(m,FUNCTIONS) and one(class_scope,m.name)==('function',m):
                    yield m,n.name


def impact_spans(tree):
    supported={n:(owner+'.' if owner else '')+n.name for n,owner in impact_definitions(tree,bindings(tree.body))}
    # Keep unsupported nested spans too; their lines must not select an outer function.
    return [dict(line=n.lineno,end=n.end_lineno,name=supported.get(n))
            for n in ast.walk(tree) if isinstance(n,FUNCTIONS)]


class Module:
    def __init__(self,row,tree):
        self.path,self.text,self.sha=row['path'],row['text'],row['sha']
        self.tree=tree
        self.scope=bindings(tree.body)
        self.imports=bindings([n for n in tree.body if isinstance(n,(ast.Import,ast.ImportFrom))])
        self.functions={}
        self.local={}
        self.methods={}
        self.writes=set()
        self.parents={c:n for n in ast.walk(tree) for c in ast.iter_child_nodes(n)}
        for node,owner in impact_definitions(tree,self.scope):self.add(node,owner)
        for n in tree.body:
            if isinstance(n,ast.ClassDef) and one(self.scope,n.name)==('other',n):
                for m in n.body:
                    if isinstance(m,FUNCTIONS):
                        for item in walk(m.body):
                            name=ref(item)
                            if (isinstance(item,ast.Attribute) and isinstance(item.ctx,(ast.Store,ast.Del))
                                    and name.startswith(('self.','cls.'))):
                                self.writes.add((n.name,name.split('.')[1]))

    def add(self,node,owner=''):
        name=(owner+'.' if owner else '')+node.name
        self.functions[node]=(name,owner)
        self.local[node]=bindings(node.body,args(node))
        if owner:self.methods[name]=node

    def site(self,n,name=''):
        return dict(path=self.path,sha=self.sha,line=n.lineno,end=getattr(n,'end_lineno',n.lineno),name=name)

    def short(self,n):
        return ' '.join((ast.get_source_segment(self.text,n) or '').split())[:128]

    def constant(self,n,fn):
        if isinstance(n,ast.Constant) and type(n.value) in (str,int):
            return n.value,n
        if not isinstance(n,ast.Name) or n.id in self.local[fn]:return None,None
        kind,site=one(self.scope,n.id)
        parent=self.parents.get(site)
        if kind=='other' and isinstance(parent,(ast.Assign,ast.AnnAssign)) and parent in self.tree.body:
            value=parent.value
            if isinstance(value,ast.Constant) and type(value.value) in (str,int):
                return value.value,parent
        return None,None

    def column(self,n,fn):
        if isinstance(n,ast.Name) and n.id in self.local[fn]:
            kind,site=one(self.local[fn],n.id)
            parent=self.parents.get(site)
            if (kind=='other' and isinstance(parent,(ast.Assign,ast.AnnAssign)) and parent in fn.body
                    and parent.lineno<n.lineno):
                n=parent.value
        if isinstance(n,ast.Subscript):
            val,site=self.constant(n.slice,fn)
            if isinstance(val,str):return '列「'+val+'」（按列名映射）',site
        val,site=self.constant(n,fn)
        if type(val) is int:return '第 '+str(val)+' 列',site
        return '列待核实',None

    def condition(self,n,fn):
        while n is not fn and n in self.parents:
            parent=self.parents[n]
            if isinstance(parent,ast.If):
                return self.short(parent.test), ('成立' if n in parent.body else '不成立' if n in parent.orelse else '')
            n=parent
        return '',''


class Impact:
    def __init__(self,rows):
        self.modules={}
        self.names=defaultdict(list)
        for row in rows:
            try:tree=ast.parse(row['text'],filename=row['path'])
            except (SyntaxError,ValueError,RecursionError):continue
            module=Module(row,tree)
            self.modules[module.path]=module
            parts=PurePosixPath(module.path).with_suffix('').parts
            self.names[parts[:-1] if parts[-1]=='__init__' else parts].append(module)

    def module_for(self,current,parts,level):
        folder=PurePosixPath(current.path).parent.parts
        if level:
            if level>len(folder):return None,True
            bases={folder[:len(folder)+1-level]}
        else:bases={(),('src',),folder}
        matches={m for base in bases for m in self.names.get(base+parts,[])}
        return (next(iter(matches)),False) if len(matches)==1 else (None,bool(matches))

    @staticmethod
    def target(module,name):
        if not module or '*' in module.scope:return None
        kind,node=one(module.scope,name)
        if kind=='function' and node in module.functions and not node.decorator_list:return module,node
        return None

    def resolve(self,module,fn,call):
        name=ref(call.func)
        if not name:return None,'动态调用'
        base,*tail=name.split('.')
        local=module.local[fn] if fn else {}
        owner=module.functions[fn][1] if fn else ''
        positional=(fn.args.posonlyargs+fn.args.args) if fn else []
        if (owner and len(tail)==1 and base in ('self','cls') and positional and positional[0].arg==base
                and one(local,base)==('argument',positional[0]) and (owner,tail[0]) not in module.writes):
            method=module.methods.get(owner+'.'+tail[0])
            if method and not method.decorator_list:return (module,method),'当前类的静态定义'
        if '*' in local or '*' in module.scope:return None,'存在通配导入'
        if base in local:
            kind,val=one(local,base)
            # Local imported names may execute conditionally; do not infer a binding.
            return None,'局部绑定或对象方法'
        if base not in module.scope:
            return None,'内置' if not tail and callable(getattr(builtins,base,None)) else '对象或目标待核实'
        kind,val=one(module.scope,base)
        if kind=='function' and not tail:
            found=self.target(module,base)
            return found,'本地静态定义' if found else '函数存在包装或重绑定'
        if kind in ('module','member') and one(module.imports,base)!=(kind,val):
            return None,'条件或动态导入待核实'
        if kind=='module' and tail:
            parts,level=val
            other,ambiguous=self.module_for(module,parts+tuple(tail[:-1]),level)
            found=self.target(other,tail[-1])
            return found,'显式导入' if found else '导入匹配不唯一' if ambiguous else '外部或未索引导入'
        if kind=='member':
            parts,level,member=val
            if tail:
                other,ambiguous=self.module_for(module,parts+(member,)+tuple(tail[:-1]),level)
                found=self.target(other,tail[-1])
            else:
                other,ambiguous=self.module_for(module,parts,level)
                found=self.target(other,member)
            return found,'显式导入' if found else '导入匹配不唯一' if ambiguous else '外部或未索引导入'
        return None,'对象方法或重绑定待核实'

    def effects(self,module,fn,fields=True):
        effects=[]
        params={a.arg for a in args(fn)}
        def add(n,action,what,evidence=None):
            test,branch=module.condition(n,fn)
            effects.append(dict(action=action,what=what,site=module.site(n),
                                evidence=module.site(evidence) if evidence else None,
                                condition=(test+'（'+branch+'）') if test and branch else ''))
        for n in walk(fn.body):
            if isinstance(n,ast.Attribute) and n.attr=='value' and isinstance(n.value,ast.Call) and last(ref(n.value.func))=='cell':
                c=n.value
                column=next((k.value for k in c.keywords if k.arg=='column'),c.args[1] if len(c.args)>1 else None)
                label,decl=module.column(column,fn)
                writing=isinstance(n.ctx,ast.Store)
                if writing:
                    p=module.parents.get(n)
                    value=p.value if isinstance(p,(ast.Assign,ast.AnnAssign)) else None
                    if isinstance(value,ast.Constant) and value.value is None:label+=' · 赋值为 None'
                add(n,'赋值单元格' if writing else '读取单元格',label,decl)
            elif isinstance(n,ast.Call):
                name=ref(n.func)
                if name and (last(name) in READS or '.' in name and last(name) in WRITES):
                    add(n,'读取调用' if last(name) in READS else '保存或写入调用',module.short(n))
            elif fields and isinstance(n,ast.Attribute) and ref(n) in ('self.'+n.attr,'cls.'+n.attr):
                if isinstance(n.ctx,(ast.Store,ast.Load)):
                    add(n,'写入对象字段' if isinstance(n.ctx,ast.Store) else '读取对象字段',ref(n))
            elif fields and isinstance(n,ast.Subscript) and ref(n.value).split('.')[0] in params:
                val,decl=module.constant(n.slice,fn)
                if val is not None and isinstance(n.ctx,(ast.Store,ast.Load)):
                    add(n,'赋值对象子项' if isinstance(n.ctx,ast.Store) else '读取对象子项',module.short(n),decl)
        unique={}
        for e in effects:
            unique.setdefault((e['action'],e['what'],e['condition']),e)
        return list(unique.values())

    def control(self,module,fn):
        guards=[]
        def stmt_call(stmt):
            value=getattr(stmt,'value',None)
            return value if isinstance(stmt,(ast.Expr,ast.Assign,ast.AnnAssign)) and isinstance(value,ast.Call) else None
        for n in walk(fn.body):
            if isinstance(n,ast.If):
                for condition,body in (('成立',n.body),('不成立',n.orelse)):
                    if body and isinstance(body[-1],(ast.Return,ast.Raise)):
                        end=body[-1]
                        guards.append(dict(text=module.short(n.test)+' '+condition+'并执行到这里时，'+
                                           ('从函数返回。' if isinstance(end,ast.Return) else '抛出异常。'),
                                           links=[module.site(n.test,'判断'),module.site(end,'返回或抛出')]))
            if isinstance(n,ast.Try) and n.handlers:
                calls=[c for s in n.body if (c:=stmt_call(s))]
                for i,c in enumerate(calls):
                    target,_=self.resolve(module,fn,c)
                    own_name=ref(c.func)
                    facts=self.effects(*target,fields=False) if target else []
                    if not ('.' in own_name and last(own_name) in WRITES or
                            any(e['action']=='保存或写入调用' for e in facts)):continue
                    later=next((x for x in calls[i+1:] if 'next' in last(ref(x.func)).lower()),None)
                    if not later:continue
                    text=('若 '+own_name+' 向外抛出异常，将跳过同一 try 中后面的 '+
                          ref(later.func)+'；是否恢复取决于异常处理。')
                    links=[module.site(c,'保存调用'),module.site(later,'后续调用'),
                           dict(module.site(n.handlers[0],'异常处理'),end=n.handlers[0].lineno)]
                    if n.finalbody:text+=' finally 仍会执行，不能据此断言不会继续。'
                    elif target:
                        tails=[h.body[-1] for t in target[1].body if isinstance(t,ast.Try) and not t.finalbody
                               and any('.' in ref(op.func) and last(ref(op.func)) in WRITES
                                       for s in t.body if (op:=stmt_call(s))) for h in t.handlers if h.body]
                        if tails and all(isinstance(t,ast.Raise) for t in tails):
                            text+=' 保存辅助函数的可见异常处理以重新抛出结束。'
                            links.extend(target[0].site(t,'辅助函数再抛出') for t in tails[:2])
                        else:text+=' 保存失败是否总会向外抛出，待核实。'
                    guards.insert(0,dict(text=text,links=links))
                    break
        return guards

    def report(self,path,line):
        module=self.modules.get(path)
        if not module:raise ValueError('该文件未能通过 Python AST 解析。')
        matches=[n for n in ast.walk(module.tree) if isinstance(n,FUNCTIONS) and n.lineno<=line<=n.end_lineno]
        if not matches:raise ValueError('请选择 Python 函数定义或函数体中的一行。')
        selected=min(matches,key=lambda n:(n.end_lineno-n.lineno,-n.lineno))
        if selected not in module.functions:raise ValueError('嵌套定义的绑定待核实；当前支持模块函数和类的方法。')
        name=module.functions[selected][0]
        incoming,outgoing,unknown=[],[],[]
        effects=self.effects(module,selected)
        seen=set()
        for m in self.modules.values():
            for fn in [None,*m.functions]:
                body=fn.body if fn else m.tree.body
                for c in walk(body):
                    if not isinstance(c,ast.Call):continue
                    target,kind=self.resolve(m,fn,c)
                    label=ref(c.func) or m.short(c.func)
                    if target==(module,selected):
                        caller=m.functions[fn][0] if fn else '模块顶层'
                        incoming.append(dict(name=caller,kind=kind,site=m.site(c),
                                             caller=m.site(fn,caller) if fn else None))
                    if m is not module or fn is not selected:continue
                    if target:
                        other,dest=target
                        outgoing.append(dict(name=other.functions[dest][0],kind=kind,site=m.site(c),
                                             target=other.site(dest)))
                        if target not in seen and target!=(module,selected):
                            seen.add(target)
                            effects.extend(dict(e,via=other.functions[dest][0]) for e in self.effects(other,dest,fields=False))
                    elif kind!='内置':
                        unknown.append(dict(name=label,kind=kind,site=m.site(c)))
        # Put direct/one-hop data effects before incidental state reads.
        effects.sort(key=lambda e:(0 if e['action'] in ('赋值单元格','保存或写入调用') else
                                   1 if e['action'] in ('读取单元格','读取调用') else 2))
        return dict(function=module.site(selected,name),incoming=incoming[:24],outgoing=outgoing[:24],
                    effects=effects[:24],unknown=unknown[:24],branches=self.control(module,selected)[:10],
                    totals=dict(incoming=len(incoming),outgoing=len(outgoing),effects=len(effects),unknown=len(unknown)),
                    parsed=len(self.modules))
