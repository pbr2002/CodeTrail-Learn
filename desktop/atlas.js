// Separate source evidence, inferred topics, and optional AI annotations.
function mapKnowledge(data,symbols,entries,indexedJS){
  const files=data.files,atlas=data.atlas
  const groups=new Map(),search=[],streams=[],metrics=new Map(),langs=new Set()
  const valid=files.filter(f=>!f.parseFailed),parents=new Map(valid.map(f=>[f.path,f.path]))
  const find=p=>{while(parents.get(p)!==p)p=parents.get(p);return p}
  const union=(a,b)=>{if(parents.has(a)&&parents.has(b))parents.set(find(a),find(b))}
  const counts={resolved:0,unknown:0,classes:0,partial:0,failed:files.length-valid.length,opaque:0,missed:0,events:0}
  const point=(f,line,title,type,end)=>({file:f.path,line,title,type,end:end||line})
  const unique=a=>[...new Set(a)]
  const items=(f,k)=>unique(f.meta.points.filter(p=>k.includes(p.type)).map(p=>p.title))
  const byName=new Map()
  for(const d of symbols){
    if(!byName.has(d.name))byName.set(d.name,[])
    byName.get(d.name).push(d)
  }
  for(const f of valid){
    const m=f.meta,deps=atlas.deps[f.path]||[]
    for(const p of deps)union(f.path,p)
    const parsed=indexedJS(f)
    if(parsed)m.parser='Acorn'
    else if(m.lang==='JavaScript')counts.failed++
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
      const binding=c.name.split('.')[0],imp=m.imports.find(i=>i.name===binding)
      const name=imp?.member||c.name.split('.').at(-1)
      const candidates=(byName.get(name)||[]).filter(d=>files[d.f]===f||deps.includes(files[d.f].path))
      if(candidates.length===1)counts.resolved++
      else counts.unknown++
    }
    const topic=f.kind==='test'?'测试验证':m.topic
    if(!groups.has(topic))groups.set(topic,[])
    const io=m.points.filter(p=>['输入','清洗','处理','输出','存储','模型'].includes(p.type))
    if(io.length)streams.push({f,io})
    const describe={
      '数据读取':items(f,['输入','处理']),'数据清洗':items(f,['清洗','处理']),
      '程序控制':items(f,['输入','条件','循环','容器']),'数据结构':items(f,['容器','循环']),
      '界面交互':m.events.map(e=>e.name),'后端接口':items(f,['接口']),
      '类与对象':m.classes.map(c=>c.name),'模型计算':items(f,['模型'])
    }[topic]||[]
    const priority=['条件判断','循环处理','按条件筛选','去重','去除缺失值','读取 Excel','读取 CSV','字典','列表']
    const rank=t=>topic==='数据结构'&&['字典','列表'].includes(t)?-1:priority.includes(t)?priority.indexOf(t):priority.length
    const names=describe.length?describe.sort((a,b)=>rank(a)-rank(b)):f.defs.map(d=>d.name+'()')
    const title=f.ai?'AI · '+f.ai.topic:m.classes.length&&['业务服务','类与对象','后端接口','数据库','数据模型'].includes(topic)?m.classes[0].name:names.slice(0,2).join(' · ')||base(f.path).replace(/\.[^.]+$/,'')
    const line=f.ai?.line||m.points.find(p=>p.title===names[0])?.line||m.points[0]?.line||f.defs[0]?.start||m.classes[0]?.line||1
    const structural=m.points.find(p=>p.line===line&&p.title===names[0])||m.points.find(p=>p.line===line)
    const classTopic=m.classes.find(c=>c.name===title&&c.line===line)
    const defined=parsed?.functions.find(d=>d.line===line)?.end||f.defs.find(d=>d.start===line)?.end
    const leaf=point(f,line,title,topic,f.ai?line:classTopic?.end||structural?.end||defined)
    groups.get(topic).push(leaf)
    search.push(leaf,...f.defs.map(d=>({...point(f,d.start,d.name+'()','函数',parsed?.functions.find(x=>x.line===d.start)?.end||d.end),id:d.id})),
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
    valid.length+' 份可索引源码 · '+entries.length+' 个候选入口 · '+symbols.length+' 个函数 · '+counts.classes+' 个类 · '+counts.events+' 处事件',
    at('条件')+' 个条件 · '+at('循环')+' 处循环 · '+at('异常')+' 处异常处理或抛出 · '+at('异步')+' 处异步语法',
    '调用位置中 '+counts.resolved+' 处匹配到唯一的本地或导入候选，'+counts.unknown+' 处未定位或属于外部库。动态分派需核实。',
    [...langs].join('、'),...issues,
    '本次复用 '+data.coverage.hits+' 份索引，'+(atlas.cached?'复用了依赖图。':'已更新依赖图。')
  ]
  return {groups,streams,search,multiple,report}
}
