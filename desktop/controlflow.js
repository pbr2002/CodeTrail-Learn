// A deliberately limited Kotlin reader for braced functions, if/else and loops.
// If a path is ambiguous, emit an explicit boundary rather than inventing an edge.
function kotlinFlow(source,fn){
  const text=source.lines, tokens=[]
  const raw=text.slice(fn.start-1,fn.end).join('\n')
  const token=/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_][A-Za-z_0-9]*|->|==|!=|&&|\|\||\?\.|\?:|[^\s]/g
  let line=fn.start,last=0,origin=0
  const advance=end=>{
    for(let pos=raw.indexOf('\n',last);pos>=0&&pos<end;pos=raw.indexOf('\n',pos+1)){
      line++;origin=pos+1
    }
    last=end
  }
  for(const m of raw.matchAll(token)){
    advance(m.index)
    const value=m[0]
    if(value.startsWith('/*')&&value.slice(2).includes('/*'))return null
    if(!value.startsWith('//')&&!value.startsWith('/*'))
      tokens.push({value:/^["']/.test(value)?'<literal>':value,line,col:m.index-origin})
    advance(m.index+value.length)
  }
  let i=0,count=0,truncated=false
  const peek=()=>tokens[i]?.value
  const read=()=>tokens[i++]
  const take=t=>peek()===t?read():null
  const balanced=(left,right)=>{
    if(!take(left))return false
    let level=1
    while(i<tokens.length){
      const {value}=read()
      if(value===left)level++
      if(value===right&&!--level)return true
    }
    return false
  }
  const node=(t,kind,title,extra={})=>({line:t.line,kind,title,...extra})
  const short=s=>s.trim().replace(/\s+/g,' ').slice(0,150)
  const range=(a,b)=>short(a.line===b.line?text[a.line-1].slice(a.col,b.col):text[a.line-1].slice(a.col)+' …')
  function body(depth){
    if(take('{')){
      const all=[]
      while(i<tokens.length&&peek()!=='}'&&!truncated){
        if(peek()===';'){read();continue}
        all.push(statement(depth))
      }
      if(!take('}')&&!truncated)throw Error('unclosed')
      return all
    }
    if(i>=tokens.length||peek()==='}')throw Error('missing statement')
    return [statement(depth)]
  }
  function statement(depth){
    const a=tokens[i],t=peek()
    const make=(kind,title,extra)=>node(a,kind,title,extra)
    if(++count>160||depth>12){
      truncated=true
      return make('opaque','其余代码未展开')
    }
    if(t==='if'||t==='while'||t==='for'){
      read()
      const begin=tokens[i]
      if(!balanced('(',')'))throw Error('condition')
      const title=t==='for'?'还有下一项？':range({...begin,col:begin.col+1},tokens[i-1])+'？'
      const yes=body(depth+1)
      if(truncated)return make('opaque','此分支包含未解析的代码，未连接后续路径')
      take(';')
      const no=(!truncated&&t==='if'&&take('else'))?body(depth+1):[]
      if(truncated)return make('opaque','此分支包含未解析的代码，未连接后续路径')
      return make(t==='if'?'if':'loop',title,{yes,no})
    }
    if(/^(?:try|when|do|fun|class|object|typealias|switch|goto|synchronized)$/.test(t)){
      truncated=true
      return make('opaque','复杂控制流未展开')
    }
    if(/^(?:break|continue)$/.test(t)){
      read()
      if(peek()==='@'){truncated=true;return make('opaque','带标签的跳转未展开')}
      return make(t,t)
    }
    const startIndex=i
    let depthParen=0,depthBrack=0,prev=null
    while(i<tokens.length){
      const b=tokens[i],v=b.value
      const outer=!depthParen&&!depthBrack
      const delimiter=outer&&(['}',';','else'].includes(v)||(prev&&b.line>prev.line&&!['=','+','-','*','/','&&','||','?:',',','.','?.',':','>'].includes(prev.value)&&!['.','?.','?:'].includes(v)))
      if(delimiter&&prev)break
      if(v==='{'||v==='->'||/^(?:if|when|try|object)$/.test(v)){
        truncated=true
        return make('opaque','复杂表达式或代码块未展开')
      }
      if(v==='(')depthParen++
      if(v===')')depthParen--
      if(v==='[')depthBrack++
      if(v===']')depthBrack--
      prev=read()
      if(depthParen<0||depthBrack<0)throw Error('unbalanced')
    }
    if(depthParen||depthBrack)throw Error('unterminated statement')
    // Explicit one-line returns/throws terminate this path; no link to later source.
    const full=short(text[a.line-1].slice(a.col,prev?.line===a.line&&tokens[i]?.line===a.line?tokens[i].col:undefined))
    const rhs=tokens.slice(startIndex,i)
    const eq=rhs.findIndex(v=>v.value==='=')
    const offset=eq>=0?eq+1:0
    const target=!/^(return|throw)$/.test(t)&&rhs[offset+1]?.value==='('&&/^[A-Za-z_]/.test(rhs[offset]?.value)?rhs[offset].value:null
    const kind=t==='return'?'return':t==='throw'?'raise':target?'call':'step'
    return make(kind,target?'调用 '+target+'()':full,{target})
  }
  try{
    // Skip signature without assuming the body starts on the same line.
    const braced=/\.(?:java|c|cpp|cc|cs|cxx)$/i.test(source.path||'')
    const fun=tokens.findIndex(t=>t.value===(braced?fn.name:'fun'))
    i=fun+1
    if(fun<0)return null
    while(peek()&&peek()!=='(')read()
    if(!balanced('(',')'))return null
    while(peek()&&!['{','=',';'].includes(peek()))read()
    if(peek()!=='{')return null
    return {name:fn.name,line:fn.start,end:fn.end,body:body(0)}
  }catch{return null}
}

// Normalize the geometry inputs independently from rendering so the meaning of
// a path can be tested: a return never reaches a join, a loop can run zero times.
function controlGraph(body,entryLine,entryName,max=26){
  const nodes=[],edges=[]
  let partial=false
  const add=(kind,title,line,level,lane)=>{
    const item={id:nodes.length,kind,title,line,level,lane}
    nodes.push(item);return item
  }
  const edge=(a,b,label='',route='')=>{if(a&&b)edges.push({from:a.id,to:b.id,label,route})}
  const widths=(list,depth=0)=>{
    if(depth>4)return 1
    return Math.max(1,...list.slice(0,26).map(n=>['if','try'].includes(n.kind)?widths(n.yes,depth+1)+widths(n.no,depth+1):n.kind==='loop'?widths(n.yes,depth+1)+1:1))
  }
  const stopKinds=new Set(['return','raise','break','continue','opaque'])
  function series(list,level,lane,context,depth=0){
    let first=null,tail=null
    for(const item of list){
      const {kind,title,line}=item
      if(nodes.length>=max||depth>=5){
        partial=true
        const mark=add('opaque','其余路径未展开',line,level,lane)
        edge(tail,mark)
        return {first:first||mark,tail:null,level:level+1}
      }
      const current=add(kind,title,line,level++,lane)
      if(item.target)current.target=item.target
      if(Number.isInteger(item.event))current.event=item.event
      if(item.endLine)current.endLine=item.endLine
      first=first||current
      edge(tail,current)
      if(kind==='if'||kind==='try'){
        const caught=[]
        const a=series(item.yes,level,lane-widths(item.no)/2,kind==='try'?{...context,caught}:context,depth+1)
        const b=series(item.no,level,lane+widths(item.yes)/2,context,depth+1)
        level=Math.max(a.level,b.level)
        const continues=(!a.first||a.tail)||(!b.first||b.tail)
        const join=continues?add('join','分支汇合',line,level++,lane):null
        edge(current,a.first||join,kind==='try'?'尝试执行':'是')
        edge(current,b.first||join,kind==='try'?'异常处理':'否')
        edge(a.tail,join);edge(b.tail,join)
        if(kind==='try')for(const thrown of caught)edge(thrown,b.first||join,'交给 catch')
        tail=join
        if(!tail)break
      }else if(kind==='loop'){
        const loop={...context,head:current,breaks:[]}
        const sub=series(item.yes,level,lane-.5,loop,depth+1)
        level=sub.level
        const join=add('join','离开循环',line,level++,lane)
        edge(current,sub.first,'进入')
        if(!item.always)edge(current,join,'不进入','bypass')
        edge(sub.tail,current,'下一轮','back')
        loop.breaks.forEach(n=>edge(n,join,'跳出','skip'))
        if(item.always&&!loop.breaks.length){
          nodes.pop();tail=null;break
        }
        tail=join
      }else if(stopKinds.has(kind)){
        if(kind==='opaque')partial=true
        if(kind==='break')context?.breaks?.push(current)
        if(kind==='raise')context?.caught?.push(current)
        if(kind==='continue')edge(current,context?.head,'下一轮','back')
        tail=null;break
      }else tail=current
    }
    return {first,tail,level}
  }
  const entry=add('origin',entryName,entryLine,0,0)
  const sequence=series(body,1,0,null)
  edge(entry,sequence.first)
  if(sequence.tail||!sequence.first){
    const tail=sequence.tail||entry
    edge(tail,add('end','正常结束',tail.line,sequence.level,0))
  }
  return {nodes,edges,partial}
}
