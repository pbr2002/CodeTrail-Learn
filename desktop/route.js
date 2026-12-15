// A route is a reading order. Never infer a call between separate entry points.
function routePlanner(model,entries,files,deps){
  const byPath=new Map(files.map(f=>[f.path,f]))
  const points=new Map()
  for(const p of model.search){
    if(!points.has(p.file))points.set(p.file,[])
    points.get(p.file).push(p)
  }
  const starts=new Map()
  for(const e of entries){
    const path=files[e.f].path
    if(!starts.has(path))starts.set(path,e)
  }
  const split=model.multiple||starts.size>1||(!starts.size&&points.size>1)
  const paths=split?[...points.keys()]:[starts.keys().next().value||points.keys().next().value].filter(Boolean)
  const details={
    '输入':'找出读入的值，看看它接下来交给了谁。',
    '容器':'找出列表元素或字典的键，试着预测一次取值的结果。',
    '条件':'给条件各找一个成立和不成立的例子，比较两条路径。',
    '循环':'找出每轮改变的变量，并判断什么时候退出循环。',
    '事件':'找出触发动作，再看注册的回调会处理什么。',
    '接口':'看请求从哪里进入，哪些参数会传给处理函数。',
    '处理':'对照处理前后的变量，看看内容或类型发生了什么变化。',
    '清洗':'选一条有缺失或重复的数据，判断处理后它是否还在。',
    '存储':'核对读写对象和条件，确认哪些记录会受影响。',
    '模型':'对照传入的数据和模型返回的结果。',
    '输出':'从这行向前找，确认输出的值在哪里生成。',
    '返回':'看返回值交给了谁，哪些分支会提前结束。',
    '异常':'找出触发失败的输入，再看程序如何处理。',
    '异步':'找出需要等待的操作，检查失败会传到哪里。',
    '函数':'对照形参、调用位置和返回值，试着用一句话说出它的职责。',
    '类':'找到对象初始化的位置，看看哪些方法会改变它的状态。',
    '测试验证':'查看断言对输入和输出做了哪些约束。'
  }
  const hints={
    '字典':'找到一个键和它对应的值。输入一个不存在的键时会怎样？',
    '列表':'找出列表中第一个和最后一个元素，看看程序如何取出它们。',
    '读取 Excel':'看文件名和工作表参数，确认后续处理的是哪一张表。',
    '读取 CSV':'确认读取的是哪个文件，第一行会被当作表头还是数据？',
    '转换类型':'查看目标类型，再想一想空值转换后会变成什么。',
    '转换数值':'假设这一列里有一段文字，转换失败时程序会怎样处理？',
    '去重':'哪些列决定两行是否重复？有重复时保留哪一行？',
    '去除缺失值':'找到检查缺失值的列，判断一行数据在什么情况下会被移除。',
    '按条件筛选':'找一条刚好处于边界的数据，判断它会被保留还是过滤。',
    '导出 Excel':'核对写入的表格、文件名和索引设置，确认哪些列会被导出。',
    '打印结果':'把打印的变量往前追一行，找出它的值来自哪里。'
  }
  function steps(path,advanced){
    const f=byPath.get(path)
    if(!f||!points.has(path))return []
    const start=starts.get(path)
    const focus=[path],seen=new Set(focus)
    if(start){
      for(const p of focus)for(const next of deps[p]||[]){
        if(!seen.has(next)&&points.has(next)&&!starts.has(next)){focus.push(next);seen.add(next)}
      }
    }
    const items=focus.flatMap(p=>points.get(p)).filter(p=>!(p.type==='条件'&&p.file===path&&p.line===start?.start&&start?.name==='__main__'))
    const list=[],used=new Map()
    function add(p,title,help){
      if(!p)return
      help=hints[p.title]||help
      const key=JSON.stringify([p.file,p.line,byPath.get(p.file).sha])
      const old=used.get(key)
      if(old){
        if(old.type==='入口'){
          old.title='入口 · '+title
          old.help=help
          old.end=p.end
        }
        return
      }
      const step={...p,title,help,key}
      list.push(step);used.set(key,step)
    }
    function pick(types,reverse=false){
      const p=reverse?items.slice().reverse().find(p=>types.includes(p.type)):items.find(p=>types.includes(p.type))
      if(!p)return
      const title=({函数:'读懂 ',类:'认识 ',事件:'触发 '})[p.type]
      add(p,title?title+p.title:p.title,details[p.type])
    }
    if(start)add({file:path,line:start.start,type:'入口'},start.script?'脚本从这里开始':'进入 '+start.name+'()',
      start.script?'先看脚本准备了哪些数据，再找第一处对这些数据的使用。':'顺着入口的第一处调用，找出程序把任务交给了谁。')
    const example=start?.script&&!advanced&&readingCase(f)
    if(example){
      const {key,input,table,literal,read,branch,output}=example
      const rows=[
        [literal,'容器','认识词典','在 '+table+' 里找到「'+key+'」。冒号左边是要查的词，右边是它的解释。'],
        [read,'输入','输入一个词','假设输入「'+key+'」，指出哪个变量保存了这个词。'],
        [branch,'条件','判断是否收录','把 '+input+' 换成「'+key+'」。它在 '+table+' 里吗？这次应该进入哪条分支？'],
        [output,'输出','取出并打印解释','把 '+table+'['+input+'] 里的变量换成刚才的词，对照第一步找到它的解释。']
      ]
      return rows.map(([node,type,title,help])=>({file:path,line:node.line,end:node.end||node.line,
        key:JSON.stringify([path,node.line,f.sha]),type,title,help,example}))
    }
    if(advanced)pick(['类'])
    pick(['输入','接口','事件'])
    if(!['数据读取','数据清洗'].includes(f.meta.topic))pick(['容器'])
    pick(['条件'])
    pick(['循环'])
    if(['数据清洗','数据读取'].includes(f.meta.topic)){
      const kinds=new Set()
      for(const p of items){
        if(!['输入','清洗','处理'].includes(p.type)||kinds.has(p.title))continue
        kinds.add(p.title)
        add(p,p.title,details[p.type])
        if(kinds.size>=6)break
      }
    }else pick(['清洗','处理','模型','存储'])
    pick(['函数'])
    pick(['异常'])
    if(advanced){
      pick(['异步'])
      pick(['事件'])
      pick(['测试验证'])
    }
    const outputs=items.filter(p=>p.type==='输出')
    if(outputs.length){
      const last=outputs.at(-1)
      add(last,last.title,details['输出'])
    }else pick(['返回'],true)
    if(!list.length){
      const leaf=points.get(path)[0]
      add(leaf,leaf.title,'从这里读起，找出这个文件提供的功能和依赖。')
    }
    if(start?.script&&start.name!=='__main__'&&list.every(p=>p.file===path))list.sort((a,b)=>a.line-b.line)
    return list
  }
  return {paths,steps}
}

function routeProgress(saved){
  // 0.3.0 keyed progress by translated lesson title as well as location.
  const done=new Set()
  for(const raw of saved||[]){
    try{
      const a=JSON.parse(raw)
      if(a.length===4&&a[2]==='认识项目')continue
      if(a.length===3||a.length===4)done.add(JSON.stringify([a[0],a[1],a.at(-1)]))
    }catch{}
  }
  return done
}
function resumeStep(steps,done,cursor){
  const current=steps.find(s=>s.key===cursor)
  return current||steps.find(s=>!done.has(s.key))||steps[0]
}

// Rank plausible starting points independently of the filesystem traversal order.
function recommendedStart(files,entries,paths,deps){
  const incoming=new Set(Object.values(deps).flat())
  const starts=new Set(entries.map(e=>files[e.f].path))
  const eligible=new Set(paths)
  function score(f){
    const types=new Set(f.meta.points.map(p=>p.type))
    const io=['输入','事件','接口'].some(t=>types.has(t))&&['输出','存储','返回'].some(t=>types.has(t))
    return (starts.has(f.path)?30:0)+(io?12:0)+(types.has('条件')?3:0)+
      (/^(main|__main__|index|app|server|manage|run)\./i.test(f.path.split('/').pop())?10:0)+
      Math.min(deps[f.path]?.length||0,4)-(incoming.has(f.path)?6:0)-(f.kind==='test'?60:0)
  }
  return files.filter(f=>eligible.has(f.path)).map(f=>({path:f.path,score:score(f)}))
    .sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path))[0]?.path
}

// Pick one concrete, source-backed example. Never run the project or infer a
// successful lookup from the last print in the other arm of a conditional.
function readingCase(f){
  const script=f.flow?.script||[]
  for(const branch of script){
    if(branch.kind!=='if')continue
    const match=branch.title.match(/^([a-zA-Z_]\w*) in ([a-zA-Z_]\w*)？$/)
    if(!match)continue
    const [,input,table]=match
    const assigned=(n,name)=>f.lines[n.line-1]?.split('=')[0].trim()===name
    const read=script.find(n=>n.line<branch.line&&n.target==='input'&&assigned(n,input))
    const dict=script.find(n=>n.line<read?.line&&n.kind==='step'&&assigned(n,table))
    const literal=f.meta.points.find(p=>p.line===dict?.line&&p.title==='字典')
    const output=branch.yes.find(n=>n.target==='print'&&f.lines[n.line-1].replace(/\s/g,'').includes(table+'['+input+']'))
    const miss=branch.no.find(n=>n.target==='print')
    if(!literal||!output||!miss)continue
    const keys=Array.from(f.lines.slice(literal.line-1,literal.end||literal.line).join('\n')
      .matchAll(/["']([\w\u4e00-\u9fff]{1,14})["']\s*:/g),m=>m[1])
    const key=keys.find(k=>/^[A-Z]{2,8}$/.test(k))||keys[0]
    if(!key)continue
    return {key,input,table,literal,read,branch,output,miss}
  }
}

function lessonGuide(steps,byPath){
  const first=steps[0],last=steps.at(-1),file=byPath.get(first.file)
  const example=first.example
  const has=t=>steps.some(s=>s.type===t||s.title==='入口 · 接收输入'&&t==='输入')
  const topics=[...new Set(steps.map(s=>byPath.get(s.file)?.meta.topic).filter(Boolean))]
  const calls=steps.filter(s=>s.type==='调用').slice(0,2).map(s=>s.title.replace(/^调用 /,''))
  let goal=has('输入')&&has('输出')?'从一次输入开始，追到最后的输出':
    has('条件')?'找出影响结果的判断，比较两种走法':
    calls.length?'从入口追到 '+calls.join('、')+'，弄清各自的职责':
    '读懂'+(topics[0]||'这段代码')+'，找出它接收和交出的数据'
  let task='换一个输入，哪些步骤会改变？请指出决定结果的那一行。'
  let focus=steps.find(s=>s.type==='条件')||steps.find(s=>s.type==='处理'||s.type==='清洗')||last
  let answer='从 '+focus.title+' 开始，'+focus.help
  if(example){
    const {key,table,input,branch,miss}=example
    goal='输入「'+key+'」后，程序怎样查到它的解释？'
    task='换成一个没收录的词，还会执行第 '+last.line+' 行吗？'
    answer='不会。第 '+branch.line+' 行判断 '+input+' 是否在 '+table+' 里。找不到时进入另一条分支，从第 '+miss.line+' 行开始打印。'
  }else if(['数据清洗','数据读取'].includes(file.meta.topic)){
    goal=has('清洗')?'跟踪一行数据，看它经过清洗后是否留下':'跟踪一行数据，从读入表格到使用它'
    task=has('清洗')?'换成一行重复或缺失的数据，它还会留下吗？':'如果换一张表，最先需要核对哪一行？'
    focus=has('清洗')?steps.find(s=>s.type==='清洗'):steps.find(s=>s.type==='输入')||first
    answer=focus.help
  }else if(has('条件')){
    const line=byPath.get(focus.file).lines[focus.line-1]?.trim()
    const cond=line?.match(/^if\s+([a-zA-Z_]\w*)\s*:/)?.[1]
    const read=file.flow?.script.find(n=>n.target==='input'&&file.lines[n.line-1].split('=')[0].trim()===cond)
    const branch=file.flow?.script.find(n=>n.kind==='if'&&n.line===focus.line)
    if(read&&branch&&focus.file===first.file&&read.line<focus.line&&branch.yes.length){
      goal='输入 abc 后，程序会进入第 '+focus.line+' 行的分支吗？'
      task='如果只按回车，结果会有什么不同？'
      answer='只按回车时，'+cond+' 是空字符串，条件不成立，会跳过第 '+branch.yes[0].line+' 行。输入 abc 时则会进入这个分支。'
      return {goal,task,focus,answer}
    }
    task='把条件反过来，哪一段代码会被跳过？'
    answer='回到 '+focus.title+'，先分别找出条件成立和不成立时执行的第一行，再比较各自的输出。'
  }else if(steps.length===1){
    task='用自己的话说说，这段代码的作用是什么？'
    answer=first.help
  }
  return {goal,task,focus,answer}
}
