// Static, best-effort JavaScript and TypeScript evidence. Never evaluates project code.
const isTypeScriptSource=path=>/\.tsx?$/i.test(path)&&!/\.d\.ts$/i.test(path)
const isImpactScript=path=>isJavaScriptSource(path)||isTypeScriptSource(path)
function parseImpactScript(file){
  if(!isTypeScriptSource(file.path))return parseJavaScript(file)
  if(typeof babelTypeScriptParser==='undefined')return null
  try{
    const plugins=['estree','typescript']
    if(/\.tsx$/i.test(file.path))plugins.push('jsx')
    return babelTypeScriptParser.parse(file.text,{sourceType:'unambiguous',plugins,attachComment:false}).program
  }catch{return null}
}
const javascriptImpact=(()=>{
  const fnTypes=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'])
  const loopTypes=new Set(['ForStatement','ForInStatement','ForOfStatement'])
  const readMethods=new Set(['readFile','readFileSync','createReadStream','readdir','readdirSync','stat','statSync'])
  const writeMethods=new Set(['writeFile','writeFileSync','appendFile','appendFileSync','createWriteStream',
    'rename','renameSync','unlink','unlinkSync','mkdir','mkdirSync'])
  const fsModules=new Set(['node:fs','node:fs/promises'])
  const at=(file,n,name='')=>({path:file.path,sha:file.sha,line:n.loc.start.line,end:n.loc.end.line,name})
  const snippet=(file,n)=>file.text.slice(n.start,n.end).trim().replace(/\s+/g,' ').slice(0,145)
  const isNode=n=>n&&typeof n.type==='string'
  const functions=n=>fnTypes.has(n?.type)
  const wrappers=new Set(['TSAsExpression','TSSatisfiesExpression','TSNonNullExpression','TSTypeAssertion','TSInstantiationExpression'])
  const unwrap=n=>{while(n&&wrappers.has(n.type))n=n.expression;return n}
  const key=n=>n?.type==='Identifier'?n.name:n?.type==='Literal'&&typeof n.value==='string'?n.value:null
  const staticMember=n=>n?.type==='MemberExpression'?(n.computed?
    (n.property.type==='Literal'?key(n.property):null):key(n.property)):null
  const makeScope=(parent,ownVar=false)=>{
    const s={parent,names:new Map()}
    s.vars=ownVar?s:parent.vars
    return s
  }
  const put=(s,name,value={})=>{
    if(!name)return
    const existing=s.names.get(name)
    if(existing)existing.ambiguous=true
    else s.names.set(name,value)
  }
  const lookup=(s,name)=>{
    for(;s;s=s.parent)if(s.names.has(name))return s.names.get(name)
    return null
  }
  const pattern=(n,emit)=>{
    if(!n)return
    switch(n.type){
      case 'Identifier':emit(n.name);break
      case 'TSParameterProperty':pattern(n.parameter,emit);break
      case 'AssignmentPattern':pattern(n.left,emit);break
      case 'RestElement':pattern(n.argument,emit);break
      case 'ArrayPattern':for(const x of n.elements)pattern(x,emit);break
      case 'ObjectPattern':for(const x of n.properties)pattern(x.type==='RestElement'?x.argument:x.value,emit);break
    }
  }
  const children=(n,emit)=>{
    for(const [k,v] of Object.entries(n)){
      if(Array.isArray(v)){for(const x of v)if(isNode(x))emit(x,k)}
      else if(isNode(v))emit(v,k)
    }
  }
  function model(file){
    const tree=parseImpactScript(file)
    if(!tree)return null
    const module=makeScope(null,true),exports=new Map(),seenExports=new Set()
    const fs=new Map(),spans=[],calls=[],writes=[],effects=[],branches=[],pending=[],signatures=[]
    const push=(n,s,owner,p=null,k='',conditional=false,instance=false)=>{
      if(n)pending.push({n,s,owner,p,k,conditional,instance})
    }
    let dynamic=false,limited=false,hasModuleSyntax=false
    const exportName=(name,spec)=>{
      if(name===null)return
      if(seenExports.has(name))exports.delete(name)
      else {seenExports.add(name);exports.set(name,spec)}
    }
    push(tree,module,null)
    for(let count=0;pending.length;count++){
      if(count>=36000){limited=true;break}
      let {n,s,owner,p,k,conditional,instance}=pending.pop()
      if(n.type.startsWith('TS')){
        if(wrappers.has(n.type))push(n.expression,s,owner,p,k,conditional,instance)
        else if(n.type==='TSParameterProperty')push(n.parameter,s,owner,p,k,conditional,instance)
        else if(n.type==='TSDeclareFunction'&&n.id)signatures.push([s,n.id.name])
        else if(['TSModuleDeclaration','TSEnumDeclaration','TSImportEqualsDeclaration'].includes(n.type))put(s,n.id?.name)
        // Type-only declarations and unsupported runtime namespaces aren't
        // traversed as if their bodies ran in the surrounding function.
        continue
      }
      if(n.type==='Decorator')continue
      if(functions(n)){
        const params=makeScope(s,true),local=makeScope(params,true)
        let label=null,decl=n
        if(n.type==='FunctionDeclaration'){
          label=n.id?.name||null
          if(n.id){
            const reliable=['Program','BlockStatement','ExportNamedDeclaration','ExportDefaultDeclaration','SwitchCase'].includes(p?.type)
            put(s,label,reliable?{function:n}:{ambiguous:true})
            // Non-module web scripts can create an Annex B var binding for
            // block-level declarations. Do not resolve a same-name outer call.
            if(s!==s.vars&&file.path.toLowerCase().endsWith('.js'))put(s.vars,label,{ambiguous:true})
          }
        }else if(p?.type==='VariableDeclarator'&&k==='init'&&p.id.type==='Identifier'){
          label=p.id.name;decl=p
        }else if(p?.type==='MethodDefinition'&&k==='value'&&!p.computed){
          label=key(p.key);decl=p
        }else if(p?.type==='ExportDefaultDeclaration'){
          label=n.id?.name||'default';decl=p
        }else if(n.type==='FunctionExpression'&&n.id){
          label=n.id.name
        }
        if(!label&&p?.type==='ExportDefaultDeclaration')label='default'
        if(p?.type==='ExportDefaultDeclaration')decl=p
        const span={n,decl,label,line:decl.loc.start.line,end:decl.loc.end.line}
        spans.push(span)
        fs.set(n,span)
        if(n.type==='FunctionExpression'&&n.id){
          // A named function expression has a private name scope outside its parameters.
          const named=makeScope(s,true)
          put(named,n.id.name,{function:n});params.parent=named
        }
        for(const a of n.params)pattern(a,id=>put(params,id))
        if(n.expression)effects.push({owner:n,node:n.body,action:'返回',what:snippet(file,n.body)})
        push(n.body,local,n,n,'body',false,false)
        for(const a of n.params)push(a,params,n,n,'params',true,false)
        continue
      }
      if(n.type==='BlockStatement'&&!(functions(p)&&k==='body'))s=makeScope(s)
      else if(n.type==='StaticBlock')s=makeScope(s,true)
      else if(n.type==='CatchClause'){
        s=makeScope(s)
        pattern(n.param,id=>put(s,id))
      }else if(loopTypes.has(n.type))s=makeScope(s)
      if(n.type==='SwitchStatement'){
        // The discriminant is evaluated before the switch's lexical block.
        const cases=makeScope(s)
        for(const c of n.cases)push(c,cases,owner,n,'cases',true,instance)
        push(n.discriminant,s,owner,n,'discriminant',conditional,instance)
        if(owner)branches.push({owner,node:n,test:n.discriminant,text:'switch：'+snippet(file,n.discriminant),targets:n.cases.slice(0,6)})
        continue
      }
      switch(n.type){
        case 'ImportDeclaration':
          hasModuleSyntax=true
          if(n.importKind==='type')break
          for(const bind of n.specifiers){
            if(bind.importKind==='type')continue
            const named=bind.type==='ImportSpecifier'?key(bind.imported):bind.type==='ImportDefaultSpecifier'?'default':null
            const spec={source:n.source.value,name:named}
            put(s,bind.local.name,{import:spec})
          }
          break
        case 'ExportDefaultDeclaration':
          hasModuleSyntax=true
          if(functions(n.declaration))exportName('default',{function:n.declaration})
          break
        case 'ExportNamedDeclaration':
          hasModuleSyntax=true
          if(n.exportKind==='type')break
          if(n.declaration?.type==='FunctionDeclaration'&&n.declaration.id)
            exportName(n.declaration.id.name,{local:n.declaration.id.name})
          if(n.declaration?.type==='VariableDeclaration')
            for(const d of n.declaration.declarations)pattern(d.id,id=>exportName(id,{local:id}))
          if(!n.source)for(const spec of n.specifiers)if(spec.exportKind!=='type')exportName(key(spec.exported),{local:key(spec.local)})
          break
        case 'ExportAllDeclaration':hasModuleSyntax=true;break
        case 'VariableDeclaration':
          for(const d of n.declarations){
            const target=n.kind==='var'?s.vars:s
            pattern(d.id,id=>put(target,id,n.kind==='const'&&d.id.type==='Identifier'&&functions(unwrap(d.init))?{function:unwrap(d.init)}:{}))
          }
          break
        case 'ClassDeclaration':
        case 'ClassExpression':
          if(n.type==='ClassDeclaration'&&n.id)put(s,n.id.name)
          s=makeScope(s)
          if(n.id)put(s,n.id.name)
          break
        case 'WithStatement':dynamic=true;break
        case 'JSXOpeningElement':
          // An uppercase tag or member tag references a value, but it is not
          // a synchronous function call. Lowercase tags are host elements.
          if(n.name.type==='JSXMemberExpression'||n.name.type==='JSXIdentifier'&&/^[A-Z_$]/.test(n.name.name)){
            calls.push({node:n,scope:s,owner,conditional,instance,jsx:true})
          }
          break
        case 'CallExpression':
        case 'NewExpression':
          calls.push({node:n,scope:s,owner,conditional,instance})
          if(unwrap(n.callee)?.type==='Identifier'&&unwrap(n.callee).name==='eval')dynamic=true
          break
        case 'UpdateExpression':
        case 'AssignmentExpression': {
          const dest=n.left||n.argument
          writes.push({scope:s,dest})
          if(owner&&!instance)effects.push({owner,node:n,action:'写入表达式',what:snippet(file,dest),conditional})
          break
        }
        case 'ForInStatement':
        case 'ForOfStatement':
          if(n.left.type!=='VariableDeclaration')writes.push({scope:s,dest:n.left})
          break
        case 'ReturnStatement':
          if(owner&&!instance)effects.push({owner,node:n,action:'返回',what:n.argument?snippet(file,n.argument):'无显式返回值',conditional})
          break
        case 'ThrowStatement':
          if(owner&&!instance)effects.push({owner,node:n,action:'抛出',what:snippet(file,n.argument),conditional})
          break
        case 'IfStatement':
        case 'ConditionalExpression':
          if(owner)branches.push({owner,node:n,test:n.test,text:'条件：'+snippet(file,n.test),targets:[n.consequent,n.alternate]})
          break
      }
      // These node types can introduce conditional execution. Mark evidence
      // without trying to predict which path or how many times it will run.
      children(n,(child,field)=>{
        const guarded=conditional||(
          (n.type==='IfStatement'||n.type==='ConditionalExpression')&&field!=='test'||
          n.type==='LogicalExpression'&&field==='right'||n.type==='CatchClause'||
          n.type==='TryStatement'||loopTypes.has(n.type)||['WhileStatement','DoWhileStatement'].includes(n.type))
        const deferred=instance||(['PropertyDefinition','ClassProperty','ClassPrivateProperty','ClassAccessorProperty'].includes(n.type)&&!n.static&&field==='value')
        push(child,s,owner,n,field,guarded,deferred)
      })
    }
    // Overload declarations have no body. If an implementation did not bind
    // the name, reserve the scope slot without claiming an outer function.
    for(const [s,name] of signatures)if(!s.names.has(name))put(s,name)
    for(const {scope,dest} of writes){
      pattern(dest,name=>{const b=lookup(scope,name);if(b)b.changed=true})
    }
    return {file,module,spans,fs,calls,branches,effects,exports,dynamic,limited,hasModuleSyntax}
  }
  function pick(m,line){
    if(!m||m.limited)return null
    const matches=m.spans.filter(s=>s.line<=line&&s.end>=line)
    // Selection contains a line, not a column. Do not choose a sibling or a
    // nested callback if that line alone cannot identify one function.
    const inner=matches.filter(a=>!matches.some(b=>b!==a&&b.decl.start>=a.decl.start&&b.decl.end<=a.decl.end))
    if(inner.length!==1||!inner[0].label)return null
    const chosen=inner[0]
    if(matches.some(x=>x!==chosen&&(x.line===chosen.line&&line===x.line||x.end===chosen.end&&line===x.end)))return null
    return chosen
  }
  function pathFrom(caller,spec,paths,partial){
    if(!(typeof spec==='string'&&/^\.\.?\//.test(spec)&&!/[\\#?%]/.test(spec)))return null
    const parts=caller.split('/').slice(0,-1)
    for(const p of spec.split('/')){
      if(p==='..'){if(!parts.length)return null;parts.pop()}
      else if(p&&p!=='.')parts.push(p)
    }
    const path=parts.join('/')
    if(!isTypeScriptSource(caller))return /\.(?:js|mjs)$/i.test(path)||isTypeScriptSource(path)?path:null
    if(isTypeScriptSource(path))return path
    let options=[]
    if(/\.js$/i.test(path))options=[path,path.slice(0,-3)+'.ts',path.slice(0,-3)+'.tsx']
    else if(/\.mjs$/i.test(path))return path
    else if(!/\.[^/]+$/.test(path))options=['.ts','.tsx','.js','.mjs'].flatMap(ext=>[path+ext,path+'/index'+ext])
    if(partial)return /\.js$/i.test(path)&&paths.has(path)?path:null
    const matches=options.filter(p=>paths.has(p))
    // A single observable relative source candidate is required. Don't infer
    // tsconfig aliases, barrels, package exports, or emit/runtime semantics.
    return matches.length===1?matches[0]:null
  }
  function callInfo(m,row,byPath,paths,partial){
    const n=row.node,callee=row.jsx?n.name:unwrap(n.callee)
    const unknown=kind=>({kind})
    if(m.dynamic||m.limited)return unknown('作用域动态或未完整分析')
    if(n.type==='NewExpression'||n.optional||callee.optional||row.instance)return unknown('构造、可选或延迟调用')
    const id=callee.type==='Identifier'||row.jsx&&callee.type==='JSXIdentifier'?callee.name:null
    const prop=staticMember(callee)??(row.jsx&&callee.type==='JSXMemberExpression'?callee.property.name:null)
    const base=id||(prop!==null&&['Identifier','JSXIdentifier'].includes(callee.object?.type)?callee.object.name:null)
    if(!base)return unknown('动态调用')
    const entry=lookup(row.scope,base)
    if(!entry)return unknown('非本地绑定或未核实')
    if(entry.ambiguous||entry.changed)return unknown('绑定不唯一或可能被重新赋值')
    if(id&&entry.function&&m.fs.has(entry.function))return {module:m,n:entry.function,kind:'词法直连'}
    const spec=entry.import
    if(!spec||id&&spec.name===null||!id&&spec.name!==null)return unknown('参数、别名或对象分派')
    const name=id?spec.name:prop
    if(!row.jsx&&fsModules.has(spec.source)&&(readMethods.has(name)||writeMethods.has(name)))
      return {effect:readMethods.has(name)?'文件读取调用':'文件写入调用',name:spec.source+'.'+name,kind:'Node 文件 API'}
    const target=m.hasModuleSyntax&&byPath.get(pathFrom(m.file.path,spec.source,paths,partial))
    if(!target||!target.hasModuleSyntax||target.dynamic||target.limited)return unknown('外部模块或未核实模块')
    const exp=target.exports.get(name)
    const binding=exp?.local&&lookup(target.module,exp.local)
    // The default function declaration has a local, mutable binding as well.
    const named=exp?.function?.type==='FunctionDeclaration'&&exp.function.id?
      lookup(target.module,exp.function.id.name):null
    const fun=exp?.function||binding?.function
    if(binding?.changed||binding?.ambiguous||named?.changed||named?.ambiguous||!fun||!target.fs.has(fun))
      return unknown('导出未定位、可变或不是直接函数')
    return {module:target,n:fun,kind:'静态 ES 模块导入'}
  }
  function report(input,path,line){
    const modules=input.rows.map(model).filter(Boolean)
    const byPath=new Map(modules.map(m=>[m.file.path,m])),m=byPath.get(path),selected=pick(m,line)
    const paths=new Set(input.paths||input.rows.map(f=>f.path))
    const language=isTypeScriptSource(path)?'TypeScript':'JavaScript'
    if(!selected)throw Error('保存的源码中未能定位唯一的 '+language+' 函数，请重新扫描或选择其它节点。')
    const incoming=[],outgoing=[],effects=[],branches=[],unknown=[]
    const say=(mod,n,name)=>at(mod.file,n,name)
    const nodeLabel=(mod,n)=>mod.fs.get(n)?.label||'匿名函数'
    const appendEffects=(mod,fun,via='')=>{
      for(const e of mod.effects){
        if(e.owner!==fun)continue
        effects.push({action:e.action,what:e.what,via,condition:e.conditional?'可能只在部分路径发生':'',site:say(mod,e.node)})
      }
    }
    const direct=new Map()
    for(const mod of modules)for(const row of mod.calls){
      const target=callInfo(mod,row,byPath,paths,input.scanLimited)
      const name=snippet(mod.file,row.jsx?row.node.name:row.node.callee)
      const kind=(row.jsx?'JSX 组件引用（非直接调用） · ':'')+target.kind+(row.conditional?' · 条件路径':'')
      if(target.module===m&&target.n===selected.n){
        incoming.push({name:row.owner?nodeLabel(mod,row.owner):'模块级代码',site:say(mod,row.node),
          caller:row.owner&&mod.fs.has(row.owner)?say(mod,mod.fs.get(row.owner).decl):null,
          kind,reference:!!row.jsx})
      }
      if(mod!==m||row.owner!==selected.n)continue
      const site=say(mod,row.node)
      if(target.effect)effects.push({action:target.effect,what:target.name,site,condition:row.conditional?'可能只在部分路径发生':''})
      else if(target.n){
        const dest=target.module.fs.get(target.n)
        outgoing.push({name,site,target:say(target.module,dest.decl),kind,reference:!!row.jsx})
        if(!row.jsx)direct.set(target.n,target.module)
      }else unknown.push({name,site,kind,reference:!!row.jsx})
    }
    appendEffects(m,selected.n)
    direct.delete(selected.n)
    for(const [fun,mod] of direct){
      const via=nodeLabel(mod,fun)
      appendEffects(mod,fun,via)
      for(const row of mod.calls){
        if(row.owner!==fun)continue
        const c=callInfo(mod,row,byPath,paths,input.scanLimited)
        if(c.effect)effects.push({action:c.effect,what:c.name,site:say(mod,row.node),via})
      }
    }
    for(const b of m.branches){
      if(b.owner!==selected.n)continue
      branches.push({text:b.text,links:[say(m,b.test,'判定'),
        ...b.targets.filter(Boolean).map((n,i)=>say(m,n,i===0?'分支':'其他分支'))]})
    }
    const order=(a,b)=>a.site.path.localeCompare(b.site.path)||a.site.line-b.site.line
    incoming.sort(order);outgoing.sort(order);effects.sort(order);unknown.sort(order)
    branches.sort((a,b)=>a.links[0].line-b.links[0].line)
    const totals={incoming:incoming.length,outgoing:outgoing.length,effects:effects.length,unknown:unknown.length}
    return {language,function:say(m,selected.decl,selected.label),incoming:incoming.slice(0,24),
      outgoing:outgoing.slice(0,24),effects:effects.slice(0,24),branches:branches.slice(0,16),unknown:unknown.slice(0,24),
      parsed:modules.filter(v=>!v.limited).length,candidateCount:input.candidateCount,
      scanLimited:input.scanLimited||modules.some(v=>v.limited),totals}
  }
  return {model,pick,report}
})()
