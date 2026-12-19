// Acorn is bundled under its MIT license. No user code is evaluated or imported.
const isJavaScriptSource=path=>/\.(?:js|mjs|cjs)$/i.test(path)
function parseJavaScript(source){
  if(!isJavaScriptSource(source.path)||!globalThis.acorn)return null
  const options={ecmaVersion:'latest',locations:true,allowHashBang:true}
  const modes=/\.cjs$/i.test(source.path)?['script']:/\.mjs$/i.test(source.path)?['module']:['module','script']
  for(const sourceType of modes){
    try{return acorn.parse(source.text,{...options,sourceType})}catch{}
  }
  return null
}
function javascriptFlow(source){
  const tree=parseJavaScript(source)
  if(!tree)return null
  const text=source.text
  const functions=[],events=[],imports=[]
  const loc=n=>n.loc.start.line
  const clip=(s,n=150)=>s.replace(/\s+/g,' ').trim().slice(0,n)
  const fragment=(n,length)=>n?clip(text.slice(n.start,n.end),length):''
  const fn=n=>n&&['ArrowFunctionExpression','FunctionExpression','FunctionDeclaration'].includes(n.type)
  const make=(kind,n,title,extra={})=>({kind,line:loc(n),title,...extra})
  const member=n=>n&&!n.computed&&n.property?.type==='Identifier'?n.property.name:null
  const label=n=>n?.type==='Identifier'?n.name:member(n)
  const eventNames=new Map()
  const named=new Map()
  for(const stmt of tree.body){
    const n=stmt.declaration||stmt
    if(n.type==='FunctionDeclaration'&&n.id)named.set(n.id.name,n)
    if(n.type==='VariableDeclaration')for(const d of n.declarations)
      if(d.id.type==='Identifier'&&fn(d.init))named.set(d.id.name,d.init)
  }
  // Find literal event registrations without treating their callbacks as startup code.
  const pending=[tree]
  for(let seen=0;pending.length&&seen<18000;seen++){
    const n=pending.pop()
    const callback=n.type==='CallExpression'?n.arguments[1]:null
    const handler=fn(callback)?callback:callback?.type==='Identifier'?named.get(callback.name):null
    if(n.type==='CallExpression'&&member(n.callee)==='addEventListener'&&typeof n.arguments[0]?.value==='string'&&handler&&events.length<24){
      const value=n.arguments[0].value
      const item={name:'事件 · '+clip(value,45),line:loc(n),origin:handler}
      eventNames.set(n.start,events.length)
      events.push(item)
    }
    for(const v of Object.values(n)){
      if(Array.isArray(v)){
        for(let i=v.length-1;i>=0;i--)if(v[i]?.type)pending.push(v[i])
      }else if(v?.type)pending.push(v)
    }
  }
  let budget=650
  function normalize(list,depth=0){
    const out=[]
    let steps=[]
    function flush(){
      if(!steps.length)return
      if(steps.length<=2)out.push(...steps)
      else{
        const first=steps[0],last=steps.at(-1)
        out.push({...first,title:'初始化与设置 · '+steps.length+' 项',endLine:last.line})
      }
      steps=[]
    }
    for(const n of list){
      if(!n)continue
      if(budget--<0||depth>10){
        flush();out.push(make('opaque',n,'其余代码未展开'));break
      }
      const type=n.type
      if(['ImportDeclaration','FunctionDeclaration','EmptyStatement'].includes(type))continue
      if(type==='ExportNamedDeclaration'||type==='ExportDefaultDeclaration'){
        flush();out.push(...normalize([n.declaration],depth+1));continue
      }
      if(type==='BlockStatement'){flush();out.push(...normalize(n.body,depth+1));continue}
      const sub=b=>normalize(!b?[]:b.type==='BlockStatement'?b.body:[b],depth+1)
      const init=type==='VariableDeclaration'&&n.declarations.length===1?n.declarations[0].init:
        type==='ReturnStatement'?n.argument:n.expression?.type==='AssignmentExpression'?n.expression.right:null
      const rhs=init?.type==='AwaitExpression'?init.argument:init
      if(rhs?.type==='ConditionalExpression'){
        flush()
        const arm=v=>[make(type==='ReturnStatement'?'return':'step',v,(type==='ReturnStatement'?'返回 ':'取值 ')+fragment(v,90))]
        out.push(make('if',rhs,fragment(rhs.test,95)+'？',{yes:arm(rhs.consequent),no:arm(rhs.alternate)}))
        if(type==='ReturnStatement')break
      }else if(rhs?.type==='CallExpression'&&rhs.callee.type==='Identifier'){
        flush()
        const target=rhs.callee.name
        out.push(make('call',rhs,'调用 '+target+'()',{target}))
        if(type==='ReturnStatement'){out.push(make('return',n,'返回调用结果'));break}
      }else if(type==='IfStatement'){
        flush()
        out.push(make('if',n,fragment(n.test,95)+'？',{yes:sub(n.consequent),no:sub(n.alternate)}))
      }else if(type==='TryStatement'&&n.handler&&!n.finalizer){
        flush()
        out.push(make('try',n,'执行 try / catch',{yes:sub(n.block),no:sub(n.handler.body)}))
      }else if(['ForStatement','ForInStatement','ForOfStatement','WhileStatement'].includes(type)&&!n.await){
        flush()
        const title=['ForInStatement','ForOfStatement'].includes(type)?'还有下一项？':n.test?fragment(n.test,95)+'？':'循环继续'
        out.push(make('loop',n,title,{yes:sub(n.body),always:type==='ForStatement'&&!n.test}))
      }else if(type==='ReturnStatement'||type==='ThrowStatement'||((type==='BreakStatement'||type==='ContinueStatement')&&!n.label)){
        flush()
        const kind={ReturnStatement:'return',ThrowStatement:'raise',BreakStatement:'break',ContinueStatement:'continue'}[type]
        out.push(make(kind,n,fragment(n)));break
      }else if(['SwitchStatement','TryStatement','DoWhileStatement','LabeledStatement','WithStatement'].includes(type)||n.await||n.label){
        flush();out.push(make('opaque',n,'复杂控制流未展开'));break
      }else{
        const e=n.expression
        if(e?.type==='CallExpression'&&eventNames.has(e.start)){
          const id=eventNames.get(e.start)
          flush();out.push(make('event',n,'监听 '+events[id].name.slice(5),{event:id}))
        }else if(e?.type==='CallExpression'&&e.callee.type==='Identifier'){
          flush();out.push(make('call',n,'调用 '+e.callee.name+'()',{target:e.callee.name}))
        }else if(e?.type==='CallExpression'&&e.callee.type==='MemberExpression'&&n.loc.end.line===loc(n)){
          steps.push(make('step',n,fragment(n,90)))
        }else if(type==='VariableDeclaration'&&n.declarations.every(d=>fn(d.init))){
          continue
        }else steps.push(make('step',n,fragment(n,90)))
      }
    }
    flush()
    return out
  }
  function functionBody(n){
    if(n.body.type==='BlockStatement')return normalize(n.body.body)
    return [make('return',n.body,'返回 '+fragment(n.body,100))]
  }
  for(const stmt of tree.body){
    if(stmt.type==='ImportDeclaration'&&/^\.{1,2}\//.test(stmt.source.value)){
      for(const s of stmt.specifiers)
        if(s.type!=='ImportNamespaceSpecifier')imports.push({name:s.local.name,member:s.imported?.name||'default',path:stmt.source.value})
    }
    const exported=stmt.type==='ExportNamedDeclaration'||stmt.type==='ExportDefaultDeclaration'
    const n=exported?stmt.declaration:stmt
    if(n?.type==='FunctionDeclaration')
      functions.push({name:n.id?.name||(stmt.type==='ExportDefaultDeclaration'?'default':''),exported:stmt.type==='ExportDefaultDeclaration'?'default':exported?n.id?.name:'',line:loc(n),end:n.loc.end.line,body:functionBody(n)})
    if(n?.type==='VariableDeclaration'){
      for(const d of n.declarations)if(d.id.type==='Identifier'&&fn(d.init))
        functions.push({name:d.id.name,exported:exported?d.id.name:'',line:loc(d),end:d.loc.end.line,body:functionBody(d.init)})
    }
  }
  const start=tree.body.find(n=>!['ImportDeclaration','FunctionDeclaration','EmptyStatement'].includes(n.type))
  const script=normalize(tree.body)
  return {functions,imports,script,start:start?loc(start):1,events:events.map(({origin,...event})=>({...event,body:functionBody(origin)}))}
}
