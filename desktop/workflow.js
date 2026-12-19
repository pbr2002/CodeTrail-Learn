// An introduction from statically located GUI actions, not a runtime trace.
function projectWorkflow(files,entries){
  const chooseOps=new Set(['askopenfilename','askopenfilenames','askdirectory'])
  const readOps=new Set(['load_workbook','read_excel','read_csv','read_parquet','read_json','read_text','read_bytes'])
  const saveOps=new Set(['save','to_excel','to_csv','to_json','write_text','write_bytes','writerow','writerows'])
  const leaf=name=>name.split('.').at(-1)
  for(const entry of entries){
    const f=files[entry.f],win=windowGraph(f,entry)
    if(!win||f.kind==='test')continue
    const functions=new Map()
    for(const fn of f.flow.functions)functions.set(fn.name,functions.has(fn.name)?null:fn)
    const calls=new Map()
    for(const c of f.meta.calls){
      if(!calls.has(c.owner))calls.set(c.owner,[])
      calls.get(c.owner).push(c)
    }
    for(const group of calls.values())group.sort((a,b)=>a.line-b.line)
    const siblings=win.handlers.filter(h=>h.kind==='button'&&
      (!win.build||h.target.startsWith(win.build.name+'.')))
    function findCall(owner,predicate,depth=3,seen=new Set()){
      if(!depth||seen.has(owner))return null
      seen.add(owner)
      for(const c of calls.get(owner)||[]){
        if(predicate(c))return c
        if(functions.get(c.name)){
          const nested=findCall(c.name,predicate,depth-1,seen)
          if(nested)return nested
        }
      }
      return null
    }
    const acts=siblings.map(h=>({...h,
      select:findCall(h.target,c=>chooseOps.has(leaf(c.name))),
      read:findCall(h.target,c=>readOps.has(leaf(c.name)))
    }))
    const member=(name,method)=>name.endsWith('.'+method)?name.slice(0,-method.length-1):null
    const passState=(select,read)=>{
      if(select.target===read.target){
        return select.select.owner===read.read.owner&&select.select.line<read.read.line
      }
      // Do not put unrelated buttons in sequence. Require a recognizable
      // value passed through the same GUI state field.
      const writes=new Set((calls.get(select.select.owner)||[]).filter(c=>c.line>=select.select.line)
        .map(c=>member(c.name,'set')).filter(Boolean))
      return (calls.get(read.target)||[]).some(c=>member(c.name,'get')&&writes.has(member(c.name,'get'))&&
        (read.read.owner!==read.target||c.line<=read.read.line))
    }
    let start,read
    for(const h of acts.filter(h=>h.select)){
      const match=acts.find(a=>a.read&&passState(h,a))
      if(match){start=h;read=match;break}
    }
    if(!start)continue
    const row=(title,fn,type,help,range=fn)=>({
      file:f.path,line:range.line,end:range.end||range.line,title,type,help,workflow:true
    })
    const atCall=(fn,c)=>{
      // A shared callback uses distinct operation blocks to avoid duplicate steps.
      if(start.target===read.target)return {line:c.line,end:c.end}
      return fn
    }
    const steps=[
      row('点击「'+start.label+'」',start.model,'输入',
        '对照界面回调：从 '+leaf(start.select.name)+' 返回用户选择；取消时不会得到有效路径。',atCall(start.model,start.select)),
      row(start.target===read.target?'读取所选内容':'点击「'+read.label+'」',read.model,'输入',
        '从界面状态取得前一步的输入，再调用 '+leaf(read.read.name)+' 读取内容。只有通过代码中的检查才继续。',atCall(read.model,read.read))
    ]
    function* blocks(nodes){
      yield nodes
      for(const n of nodes){
        if(n.yes)yield* blocks(n.yes)
        if(n.no)yield* blocks(n.no)
      }
    }
    function saveSite(fn,seen=new Set(),depth=3){
      if(!fn||!depth||seen.has(fn.name))return null
      seen.add(fn.name)
      for(const block of blocks(fn.body)){
        const ordered=block.filter(n=>n.kind==='call'&&n.target)
        for(const [i,n] of ordered.entries()){
          const isWrite=m=>saveOps.has(leaf(m.name))&&m.name.includes('.')
          if(!(isWrite({name:n.target})||functions.get(n.target)&&findCall(n.target,isWrite)))continue
          const next=ordered.slice(i+1).find(c=>/(?:^|_)next(?:_|$)/i.test(leaf(c.target))&&functions.get(c.target))
          if(next){
            const firstWrite=ordered.slice(0,i).reverse()
              .find(c=>/^write_/.test(leaf(c.target))&&functions.get(c.target))
            return {fn,write:n,next,firstWrite}
          }
        }
        for(const n of ordered){
          const linked=saveSite(functions.get(n.target),seen,depth-1)
          if(linked)return linked
        }
      }
      return null
    }
    for(const h of siblings){
      const chain=saveSite(h.model)
      if(!chain)continue
      const sourceCalls=calls.get(chain.fn.name)||[]
      const commit=sourceCalls.find(c=>c.line===chain.write.line&&c.name===chain.write.target)
      const advance=sourceCalls.find(c=>c.line===chain.next.line&&c.name===chain.next.target)
      const writeLine=chain.firstWrite?.line||chain.write.line
      const end=commit?.end||chain.write.line
      const state=f.meta.state||[]
      const loadLine=read.read.owner===read.target?read.read.line:
        (calls.get(read.target)||[]).find(c=>c.name===read.read.owner)?.line
      const loaded=new Set(state.filter(v=>v.owner===read.target&&v.write&&(!loadLine||v.line>=loadLine)).map(v=>v.name))
      if(!state.some(v=>v.owner===chain.fn.name&&!v.write&&v.line>=writeLine&&v.line<=end&&loaded.has(v.name)))continue
      steps.push(row('「'+h.label+'」后保存',chain.fn,'输出',
        '由「'+h.label+'」进入写入流程。对照保存前的检查，以及失败时是否会继续。',
        {line:writeLine,end}))
      steps.push(row('保存后寻找下一项',chain.fn,'处理',
        '同一成功分支先保存，再调用 '+leaf(chain.next.target)+'。没有下一项或保存失败时，不保证跳转。',
        {line:chain.next.line,end:advance?.end||chain.next.line}))
      break
    }
    return steps
  }
  return []
}
