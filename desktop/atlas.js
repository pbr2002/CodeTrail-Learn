// The local index powers search and coverage. Only verified Codex nodes populate the map.
function mapKnowledge(data,symbols,entries,indexedJS){
  const files=data.files,atlas=data.atlas
  const groups=new Map(),search=[],streams=[],metrics=new Map(),langs=new Set()
  const valid=files.filter(f=>!f.parseFailed),parents=new Map(valid.map(f=>[f.path,f.path]))
  const find=p=>{while(parents.get(p)!==p)p=parents.get(p);return p}
  const union=(a,b)=>{if(parents.has(a)&&parents.has(b))parents.set(find(a),find(b))}
  const counts={resolved:0,external:0,builtin:0,unknown:0,classes:0,partial:0,
    failed:files.length-valid.length,opaque:0,missed:0,events:0}
  const cover=data.coverage,localPythonNames=new Set(cover.pythonNames||[])
  const canClassifyExternal=!!cover.pythonNames&&!cover.scope&&!cover.only&&!cover.offset&&!cover.more&&!cover.scanLimited
  const point=(f,line,title,type,end)=>({file:f.path,line,title,type,end:end||line})
  const byName=new Map()
  for(const d of symbols){
    if(files[d.f].parseFailed)continue
    if(!byName.has(d.name))byName.set(d.name,[])
    byName.get(d.name).push(d)
  }
  for(const f of valid){
    const m=f.meta,deps=atlas.deps[f.path]||[]
    for(const p of deps)union(f.path,p)
    const parsed=indexedJS(f)
    if(parsed)m.parser='Acorn'
    if(m.parser==='词法')counts.partial++
    langs.add(m.lang+' · '+m.parser)
    counts.classes+=m.classes.length
    counts.events+=parsed?parsed.events.length:m.events.length
    for(const p of m.points)metrics.set(p.type,(metrics.get(p.type)||0)+1)
    if(f.flow){
      let n=0
      const check=body=>{for(const s of body||[]){
        if(s.kind==='if')n++
        if(s.kind==='opaque')counts.opaque++
        check(s.yes);check(s.no)
      }}
      check(f.flow.script)
      f.flow.functions.forEach(d=>check(d.body))
      counts.missed+=Math.max(0,m.points.filter(p=>p.type==='条件').length-n)
    }
    for(const c of m.calls){
      if(c.builtin){counts.builtin++;continue}
      const binding=c.name.split('.')[0],imports=m.imports.filter(i=>i.name===binding)
      const imp=imports.length===1&&!m.rebound?.includes(binding)?imports[0]:null
      const root=imp?.module.split('.')[0]
      if(canClassifyExternal&&m.lang==='Python'&&m.parser==='AST'&&root&&!imp.level&&!localPythonNames.has(root)){
        counts.external++;continue
      }
      const name=imp?.member||c.name.split('.').at(-1)
      const candidates=(byName.get(name)||[]).filter(d=>files[d.f]===f||deps.includes(files[d.f].path))
      if(candidates.length===1)counts.resolved++
      else counts.unknown++
    }
    search.push(point(f,1,base(f.path),'文件'),...f.defs.map(d=>({...point(f,d.start,d.name+'()','函数',parsed?.functions.find(x=>x.line===d.start)?.end||d.end),id:d.id})),
      ...m.classes.map(d=>point(f,d.line,d.name+(d.bases.length?' 继承 '+d.bases.join('、'):''),'类',d.end)),
      ...m.events.map(e=>point(f,e.line,e.name,'事件')),...m.points.map(p=>point(f,p.line,p.title,p.type,p.end)))
  }
  const components=new Set([...parents.keys()].map(find)).size
  const independent=entries.filter(e=>e.script&&!atlas.deps[files[e.f].path]?.length)
  const multiple=(independent.length>1||entries.length>2)&&components>1
  const at=k=>metrics.get(k)||0
  const issues=[
    !entries.length&&valid.length?'没有确定的程序入口，可从功能架构选择文件。':'',
    counts.failed?counts.failed+' 份语法解析失败，请检查源码或语法版本。':'',
    counts.partial?counts.partial+' 份使用词法索引，条件和调用仅作线索。':'',
    counts.missed||counts.opaque?'Python 控制图有 '+counts.missed+' 处条件未单独展开，'+counts.opaque+' 处复杂结构保留源码位置。':'',
    data.coverage.more?'当前批次已达到容量限制，请查看下一批。':'',
    components>1?components+' 个未通过已识别导入关联的文件组。独立脚本可分别阅读。':''
  ].filter(Boolean)
  const report=[
    valid.length+' 份可索引源码 · '+entries.length+' 个候选入口 · '+[...byName.values()].reduce((n,v)=>n+v.length,0)+' 个函数 · '+counts.classes+' 个类 · '+counts.events+' 处事件',
    at('条件')+' 个条件 · '+at('循环')+' 处循环 · '+at('异常')+' 处异常处理或抛出 · '+at('异步')+' 处异步语法',
    '调用线索：'+counts.resolved+' 处唯一的本地候选 · '+counts.external+' 处指向外部导入 · '+
      counts.builtin+' 处 Python 内置 · '+counts.unknown+' 处未定位。',
    '外部导入是当前项目源码中未找到对应模块的静态绑定，不代表依赖已安装。未定位也包含动态调用、无法核实的对象方法及不完整索引。',
    atlas.singleFileRefresh?'单文件已重新索引，跨文件依赖仍以之前的全项目扫描为准。':'',
    [...langs].join('、'),...issues,
    '本次复用 '+data.coverage.hits+' 份索引，'+(atlas.cached?'复用了依赖图。':'已更新依赖图。')
  ].filter(Boolean)
  const index=search.slice()
  function setModules(modules){
    groups.clear()
    search.length=0
    for(const m of modules){
      if(!groups.has(m.title))groups.set(m.title,[])
      for(const n of m.nodes){
        const leaf={...n,file:n.path,end:n.line,type:m.title,savedNode:!!atlas.snapshot}
        groups.get(m.title).push(leaf)
        search.push(leaf)
      }
    }
    search.push(...index)
  }
  setModules(atlas.plan?.architecture||atlas.partial||[])
  return {groups,streams,search,multiple,report,setModules,indexed:valid.length,counts}
}
