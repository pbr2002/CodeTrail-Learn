// A desktop event loop waits for independent triggers. The registrations are
// not a sequence of calls. Only include callbacks with a unique local target.
function windowGraph(file,start){
  const py=file.flow,window=py?.window
  if(!window||!start)return null
  const methods=new Map()
  for(const f of py.functions)methods.set(f.name,methods.has(f.name)?null:f)
  const reachable=new Set(),queue=[start.script?'':start.name]
  const visit=list=>{
    for(const n of list){
      if(n.target&&methods.get(n.target))queue.push(n.target)
      if(n.yes)visit(n.yes)
      if(n.no)visit(n.no)
    }
  }
  while(queue.length){
    const id=queue.pop()
    if(reachable.has(id))continue
    reachable.add(id)
    visit(id?methods.get(id)?.body||[]:py.script)
    for(const b of window.builds)if(b.scope===id)queue.push(b.name+'.__init__')
    for(const e of window.events)if(e.scope===id&&methods.get(e.target))queue.push(e.target)
  }
  const loop=window.loops.find(n=>reachable.has(n.scope))
  if(!loop)return null
  const builds=window.builds.filter(b=>reachable.has(b.scope)&&methods.get(b.name+'.__init__'))
  const handlers=[]
  for(const event of window.events){
    if(!reachable.has(event.scope))continue
    const model=methods.get(event.target)
    if(!model)continue
    handlers.push({...event,model})
  }
  if(!handlers.length)return null
  const root=methods.get(loop.scope)
  return {loop,root,build:builds.find(b=>b.scope===loop.scope),handlers}
}

// Look for the first decision behind a short chain of forwarding functions.
// Never fold dynamic calls or a recursive reference into a sequential path.
function linkedBranch(file,model,graph,resolve){
  const decision=n=>['if','try','loop'].includes(n.kind)&&!n.title.includes('__name__')
  if(graph.nodes.some(decision))return null
  const key=(f,m)=>f.path+'#'+m.line+'#'+m.name
  const seen=new Set([key(file,model)])
  const queue=graph.nodes.filter(n=>n.target).map(n=>({anchor:n,site:n,file,model,path:[]}))
  for(let i=0;i<Math.min(queue.length,40);i++){
    const item=queue[i]
    const target=resolve(item.file,item.site.target,item.model)
    if(!target||seen.has(key(target.file,target.model)))continue
    seen.add(key(target.file,target.model))
    const path=[...item.path,target.model.name.split('.').at(-1)]
    const g=controlGraph(target.model.body,target.model.line,'函数 · '+path.at(-1),32)
    if(g.nodes.some(decision))return {...target,anchor:item.anchor,path,graph:g}
    if(path.length<5)for(const site of g.nodes.filter(n=>n.target))queue.push({...target,anchor:item.anchor,site,path})
  }
  return null
}
