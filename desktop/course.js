// Teaching material stays separate from the graph. All locations are relative
// to the indexed snapshot, never executable requests from the model.
function readingCourse({main,byPath,groups,entries,deps,plan,limited,workflow=[],snapshot=null}){
  const chapters=[],seen=new Set(),covered=new Set()
  const fileName=s=>s.split('/').at(-1)
  const stepKey=(f,line)=>JSON.stringify([f.path,line,f.sha])
  function chapter(title,goal,rows,ai=false){
    const unique=[]
    for(const row of rows){
      const f=byPath.get(row.file)
      const sha=ai&&snapshot?snapshot.get(row.file):null
      const old=!!sha&&sha!==f?.sha
      if(!old&&!f?.lines[row.line-1]?.trim())continue
      const key=old?stepKey({path:row.file,sha},row.line):stepKey(f,row.line)
      if(seen.has(key))continue
      seen.add(key);covered.add(row.file)
      const point=old?null:f.meta.points.find(p=>p.line===row.line)
      unique.push({...row,key,type:row.type||point?.type||'处理',end:row.end||point?.end||row.line,ai})
    }
    if(unique.length)chapters.push({title,goal,steps:unique,ai})
  }
  if(plan){
    if(workflow.length)chapter('从界面操作开始','先沿可核实的界面回调阅读，再看项目讲解。是否运行到后续代码取决于操作和分支。',workflow)
    for(const part of plan.chapters){
      chapter(part.title,part.goal,part.steps.map(s=>({...s,file:s.path,help:s.explain,
        quiz:{question:s.question,yes:s.answer,no:s.distractor,hint:s.hint,reason:s.reason}})),true)
    }
  }
  const start=main[0],example=start?.example
  if(!chapters.length&&start){
    const guide=lessonGuide(main,byPath)
    const rows=main.slice()
    if(example)rows.push({file:start.file,line:example.miss.line,title:'对照未收录的情况',type:'输出',
      help:'换成词典里没有的词。条件不成立时，程序会跳过成功分支，转到这里。',example})
    const linked=new Set(rows.map(s=>s.file)).size>1
    const title=example?'查词的两种结果':linked?'追踪跨文件调用':rows.some(s=>s.type==='清洗')?'跟踪一行数据':
      rows.some(s=>s.type==='输入')?'从输入到处理':entries.length?'从入口开始':'认识核心功能'
    chapter(title,example?'输入「'+example.key+'」和一个未收录的词，分别会看到什么？':guide.goal,rows)
  }
  // Connected modules first. Unrelated scripts are comparisons, not invented calls.
  const reachable=new Set(covered)
  for(const name of reachable)for(const p of deps[name]||[])reachable.add(p)
  const categories=[
    ['补全模块分工','找出入口依赖了哪些模块，各自提供了什么。'],
    ['比较取值与判断','对照不同写法，找出数据存在何处、条件如何改变结果。'],
    ['从表格里读数据','对照读取方式，找出哪一行把文件变成了可处理的数据。'],
    ['筛选与清洗','跟踪一行数据，判断哪些值会被保留、改变或剔除。'],
    ['核对其他功能','定位各模块的输入与结果，区分独立功能和直接调用。'],
    ['用测试验证','用测试里的预期结果检验对主线的理解。']
  ]
  const buckets=categories.map(()=>[])
  for(const [topic,files] of plan?[]:groups){
    for(const leaf of files){
      if(covered.has(leaf.file))continue
      const f=byPath.get(leaf.file)
      const kind=f.kind==='test'?5:reachable.has(leaf.file)?0:
        ['数据结构','程序控制','输入输出'].includes(topic)?1:topic==='数据读取'?2:topic==='数据清洗'?3:4
      buckets[kind].push({f,leaf,topic})
    }
  }
  for(const [index,bucket] of buckets.entries()){
    const rows=[]
    for(const {f,leaf,topic} of bucket){
      const points=f.meta.points
      const relevant=points.filter(p=>['输入','输出','清洗','处理','容器','条件','循环','接口','事件','返回'].includes(p.type))
      let selected=[]
      if(index===2||index===3){
        // Keep separate filters and output destinations even when they use the same method.
        const kinds=new Set()
        selected=relevant.filter(p=>{
          const key=['按条件筛选','导出 Excel','导出 CSV','读取 Excel','读取 CSV'].includes(p.title)?p.line:p.title
          if(!['输入','处理','清洗','输出'].includes(p.type)||kinds.has(key))return false
          kinds.add(key)
          return true
        })
      }else if(index===1){
        const first=relevant.find(p=>['输入','容器'].includes(p.type))||relevant[0]
        const decision=relevant.find(p=>p.line>first?.line&&['条件','循环'].includes(p.type))
        selected=[first,decision].filter(Boolean)
      }
      if(!selected.length)selected=[points.find(p=>p.line===leaf.line)||leaf]
      for(const p of selected){
        const op=p.title.split(' · ')[0],line=f.lines[p.line-1]?.trim()||''
        const write=line.match(/^([a-zA-Z_]\w*)\.to_(?:csv|excel)\(/)
        const filter=line.match(/^([a-zA-Z_]\w*)\s*=(?!=)/)
        const title=write?'导出 '+write[1]:filter&&op==='按条件筛选'?'筛选为 '+filter[1]:op
        rows.push({...p,file:f.path,title,op,topic,extra:true,linked:index===0,
          help:index===5?'对照断言，找出输入和预期结果。':'对照这段源码，指出它接收的值和产生的结果。'})
      }
    }
    chapter(...categories[index],rows)
  }
  const steps=[]
  for(const [i,c] of chapters.entries()){
    c.start=steps.length
    for(const s of c.steps){s.chapter=i;steps.push(s)}
  }
  if(!steps.length)return {steps,chapters}
  const first=steps[0],areas=chapters.slice(1).map(c=>c.title)
  const name=fileName(first.file)
  const purpose=example?'用输入的词查字典，命中时显示解释，未命中时给出提示。':
    main.some(s=>s.type==='调用')?'从 '+name+' 的调用出发，跟踪参数传到哪里、结果如何返回。':
    '从 '+name+' 的「'+first.title+'」入手，观察'+(byPath.get(first.file)?.meta.topic||'核心代码')+'的处理过程。'
  const summary=(workflow.length?'界面路线来自本机可核实的回调与调用位置。':'')+(plan?.summary||(!entries.length?'未识别到明确入口。':'')+purpose+
    (areas.length?'接着'+areas.slice(0,3).join('、')+'。':''))
  const guide=snapshot?{focus:first,task:first.quiz?.question||'回顾上次讲解。',answer:first.quiz?.reason||first.help}:
    lessonGuide(chapters[0].steps,byPath)
  const target=chapters.find(c=>c.ai)?.steps.at(-1)
  if(target?.quiz){
    Object.assign(guide,{task:target.quiz.question,answer:target.quiz.reason,focus:target})
  }
  for(const [i,s] of steps.entries()){
    const before=steps[i-1],next=steps[i+1]
    const f=byPath.get(s.file)
    const move=before&&before.file!==s.file
    const compare=move&&s.extra&&!s.linked
    if(s.workflow){
      s.why=chapters[0].goal
      s.explain=s.help
      s.transition=next?.workflow?'接着看「'+next.title+'」对应的代码。':'接着阅读 Codex 的项目讲解。'
    }else if(!s.ai){
      const info=teachLocation(s,f)
      s.why=info.why||(compare?'换一个独立例子。对比「'+before.title+'」和「'+s.title+'」怎样处理数据。':
        move&&s.linked?'入口依赖了这个模块。找出它向其他代码提供的功能。':
        before?'刚才读了「'+before.title+'」，现在要弄清「'+s.title+'」对结果的影响。':chapters[0].goal)
      s.explain=info.explain||s.help
      s.quiz=info.quiz
      s.branch=info.branch
      s.transition=next?(next.extra&&next.file!==s.file&&!next.linked?
        '换到 '+fileName(next.file)+' 的独立练习，对比「'+s.title+'」与「'+next.title+'」的处理方式。':
        next.file!==s.file?'转到 '+fileName(next.file)+' 第 '+next.line+' 行，核对「'+next.title+'」的作用。':
        '接着看第 '+next.line+' 行，'+(next.help||next.title)):'回想整个过程，准备核对你的理解。'
    }
  }
  return {steps,chapters,summary,guide,goal:plan?.goal||chapters[0].goal,limited,files:covered.size}
}

function teachLocation(s,f){
  const code=f.lines[s.line-1].trim(),short=code.slice(0,80)
  const name=code.match(/^(?:(?:const|let|var|val)\s+)?([\w$]+)\s*=(?!=)/)?.[1]
  const incoming=f.meta.values?.find(e=>e.end===s.line)
  const source=incoming?'变量 '+incoming.name+' 来自第 '+incoming.start+' 行。':''
  const out=name?'结果保存到 '+name+'。':''
  const quiz=(question,yes,no,hint,reason)=>({question,yes,no,hint,reason})
  const example=s.example
  if(example){
    const {input,table,key,literal,branch,output,miss}=example
    if(s.line===literal.line)return {
      why:'查词之前，先弄清程序怎样把一个词和它的解释配对。',
      explain:table+' 是一个字典。「'+key+'」是键，冒号右边的内容是对应的解释。可以用键直接取值。',
      quiz:quiz('想查「'+key+'」的含义，用什么作键？',key,'它的解释','看词条的冒号两边。','字典通过左边的键定位右边的值。')}
    if(s.line===example.read.line)return {
      why:'词典已经准备好了。程序还缺一个要查的词。',
      explain:'输入「'+key+'」并回车，input() 返回字符串，赋值后 '+input+' 保存这个词，词典本身不变。',
      quiz:quiz('回车后，哪个变量保存刚输入的词？',input,table,'看 input() 左侧的赋值目标。',input+' 保存输入，'+table+' 存放词条。')}
    if(s.line===branch.line)return {
      why:'先确认键存在，才能安全地按键取值。',
      explain:'把 '+input+' 换成「'+key+'」。in 检查的是 '+table+' 的键。这个键在词典里，所以会走条件成立的分支。',
      branch:[{label:'已收录',line:output.line},{label:'未收录',line:miss.line}],
      quiz:quiz('输入一个没有收录的词，哪行会执行？','第 '+miss.line+' 行','第 '+output.line+' 行',
        '回看第 '+branch.line+' 行。键不存在时，in 的结果为假。','条件为假就跳过第 '+output.line+' 行，进入 else 的第 '+miss.line+' 行。')}
    if(s.line===output.line)return {
      why:'确认词典里有这个键之后，才需要取出它的解释。',
      explain:table+'['+input+'] 相当于 '+table+'["'+key+'"]。print 把取到的值显示出来。',
      quiz:quiz('方括号表达式取到了什么？','对应的解释','是否存在这个词','比较 in 和方括号的作用。','in 返回真假，方括号按键取出具体的值。')}
    return {why:'现在换一个输入，检查程序如何处理查不到的情况。',
      explain:'第 '+branch.line+' 行条件为假，程序跳过取值语句，执行 else 中的提示。这是另一次输入的结果。',
      quiz:quiz('一次查询会同时走这两个分支吗？','只走一个','两个都走','检查 else 和 if 的缩进。','同一次判断的成立分支和 else 分支互斥。')}
  }
  const exportFile=code.match(/^([a-zA-Z_]\w*)\.to_(excel|csv)\(\s*['"]([^'"]+)['"]/)
  if(exportFile){
    const [,table,,destination]=exportFile
    const file=destination.split(/[\\/]/).pop()
    const matched=f.meta.values?.find(e=>e.name===table&&e.end===s.line)
    return {why:matched?'回到第 '+matched.start+' 行，检查 '+table+' 最后一次赋值时保留了哪些数据。':'核对要保存的表格和输出文件。',
      explain:'这里把 '+table+' 写入 '+file+'。'+(/index\s*=\s*False/.test(code)?'index=False 表示不额外写入行索引。':''),
      quiz:quiz('哪一个对象会被写入 '+file+'？',table,'当前所有表格','看方法名前面的对象。','调用 to_'+exportFile[2]+' 的对象是 '+table+'，只导出这张表。')}
  }
  // Only construct a boundary example when the entire boolean expression is
  // a conjunction of numeric comparisons on columns of the same table.
  if(s.op==='按条件筛选'||s.title==='按条件筛选'){
    const filter=code.match(/^\w+\s*=\s*(\w+)\s*\[(.+)\]\s*(?:#.*)?$/)
    const parts=filter?.[2].split('&').map(t=>t.trim().replace(/^\((.*)\)$/,'$1').trim()
      .match(/^(\w+)\[['"]([^'"]+)['"]\]\s*(>=|<=|>|<)\s*(-?\d+)$/))
    if(parts?.length&&parts.length<=4&&parts.every(t=>t&&t[1]===filter[1]&&Number.isSafeInteger(+t[4]))){
      const sample=new Map()
      for(const [,,k,,n] of parts)if(!sample.has(k))sample.set(k,+n)
      const tests=parts.map(([,,k,op,n])=>{
        const x=sample.get(k),y=+n
        return {cond:k+' '+op+' '+n,ok:op==='>'?x>y:op==='<'?x<y:op==='>='?x>=y:x<=y}
      })
      const pass=tests.every(t=>t.ok)
      const row=[...sample].map(([k,n])=>k+' = '+n).join('，')
      return {why:'在临界值上，是否含等号会改变筛选结果。',
        explain:'从 '+filter[1]+' 里保留满足'+(parts.length>1?'全部':'这个')+'条件的行。'+tests.map(t=>t.cond).join(' 且 ')+'。'+out,
        quiz:quiz('假设一行数据为 '+row+'。会留下吗？',pass?'留下':'剔除',pass?'剔除':'留下',
          '逐一核对 > 和 >= 的区别。'+(parts.length>1?'& 要求每个条件都成立。':''),
          tests.map(t=>t.cond+(t.ok?' 成立':' 不成立')).join('，')+'，所以'+(pass?'保留':'剔除')+'这一行。')}
    }
  }
  const recipes={
    '转换类型':['astype 把选中的数据转成指定类型。','改变数据类型','删除整列'],
    '转换数值':['to_numeric 尝试把输入转换成数值，遇到无效内容时要看 errors 参数。','转换成数值','对数据排序'],
    '查看字段':['info 展示各列的类型和非空数量。','查看字段信息','写入文件'],
    '统计概况':['describe 汇总各列的统计信息。','计算统计量','填补空值'],
    '查询数据库':['read_sql 读取查询结果，注意传入的查询和数据库连接。','读取查询结果','写入新表'],
    '读取 CSV':['read_csv 按文本中的分隔符把内容读成表格。','从 CSV 读入表格','输出到 Excel'],
    '读取 Excel':['read_excel 从工作簿读取数据。先看路径，再找工作表参数。','读取工作簿','写入工作簿'],
    '去重':['drop_duplicates 根据指定列识别重复记录。留意 subset 和 keep 参数。','处理重复记录','填补空值'],
    '去除缺失值':['dropna 依据缺失值和参数舍弃行或列。','舍弃含缺失值的行或列','把缺失值替换为零'],
    '填补缺失值':['fillna 给缺失位置补值，具体值由参数指定。','替换缺失值','删除重复行'],
    '导出 Excel':['to_excel 将表格写出。核对输出路径和 index 参数。','写出表格','加载表格'],
    '导出 CSV':['to_csv 将表格保存为分隔文本。','写出表格','读取文本'],
    '按条件筛选':['方括号里的比较产生一组真假值，只留下条件成立的记录。','保留条件成立的行','保留条件为假的行'],
    '预览数据':['head 取开头的若干行，用来检查读取结果。','查看开头的行','修改全部记录']
  }
  const recipe=recipes[s.op||s.title]
  if(recipe)return {why:source||'先定位「'+s.title+'」对一行数据做了什么。',explain:recipe[0]+out,
    quiz:quiz('这行代码的作用是什么？',recipe[1],recipe[2],'找出第 '+s.line+' 行调用的方法或条件。',recipe[0])}
  if(s.type==='条件'){
    const test=code.match(/^if\s+([a-zA-Z_]\w*)\s*:/)?.[1]
    const branch=f.flow?.script.find(n=>n.line===s.line&&n.kind==='if')
    const arms=[{label:'成立',line:branch?.yes?.[0]?.line},{label:'不成立',line:branch?.no?.[0]?.line}].filter(a=>a.line)
    if(test&&branch&&f.flow.script.some(n=>n.target==='input'&&n.line<s.line&&f.lines[n.line-1].split('=')[0].trim()===test)){
      return {why:'现在要区分有效输入和空输入。',explain:test+' 是输入的字符串。只按回车会得到空字符串，条件为假。输入 abc 时条件为真。',branch:arms,
        quiz:quiz('只按回车，会进入 if 的成立分支吗？','不会','会','想想空字符串在条件中是真还是假。','空字符串在 Python 中为假，会跳过成立分支。')}
    }
    return {why:'这个条件决定哪些语句会执行。',explain:'读「'+short+'」，分别假设条件成立和不成立，沿缩进或花括号定位对应的语句。',branch:arms,
      quiz:quiz('条件为假时，成立分支会执行吗？','跳过成立分支','执行成立分支','留意条件控制的代码范围。','条件成立才进入这个分支。')}
  }
  const loop=code.match(/^for\s+(\w+)\s+in\s+(.+):/)
  if(loop)return {why:'先确定每一轮拿到哪一个元素，才能读懂循环体。',
    explain:'每轮从 '+loop[2]+' 中取一项赋给 '+loop[1]+'，再执行缩进里的语句。',
    quiz:quiz('哪一个变量接收每轮的元素？',loop[1],'循环中没有赋值','找 for 和 in 之间的名字。','for 在每轮更新 '+loop[1]+'。')}
  if(name&&/\binput\s*\(/.test(code))return {why:'先找到这次操作从哪里取得输入。',explain:'input() 读取输入。'+out,
    quiz:quiz('哪个变量接住这次赋值？',name,'input','看等号左侧。','赋值目标是 '+name+'。')}
  if(s.type==='返回')return {why:'这里决定调用方会拿到什么。',explain:'「'+short+'」将结果交回调用方，并结束这次函数调用。',
    quiz:quiz('return 把结果交给谁？','调用方','自动打印到终端','比较 return 与 print。','return 交回结果，显示结果还需要输出操作。')}
  if(s.type==='调用')return {why:'这一步把工作交给另一个函数。',explain:'对照「'+short+'」中的参数和目标函数的形参。'+out,
    quiz:quiz('怎样确定传入的值在函数里叫什么？','对照调用参数和形参','只看文件名','找函数定义的参数列表。','值通过参数传递，文件名无法说明参数如何绑定。')}
  if(s.type==='输出'&&/\bprint(?:ln)?\s*\(/.test(code))return {why:'从这里可以核对用户最终看到的内容。',explain:source+'「'+short+'」把括号里的值显示出来。',
    quiz:quiz('这行会做什么？','显示括号里的值','重新读取用户输入','看最外层函数名。','print 或 println 会输出传入的值。')}
  if(s.title==='列表'||s.title==='字典'){
    const list=s.title==='列表'
    return {why:'对照数据的组织方式，判断下一步怎样取值。',explain:(list?'列表按位置保存元素，第一个位置的下标是 0。':'字典把键和值配成一对，可通过键取出值。')+out,
      quiz:quiz('这里通常怎样取值？',list?'按位置下标':'按键名',list?'按键名':'按位置下标','观察数据用方括号还是键值对组织。','列表按位置取值，字典按键取值。')}
  }
  return {why:source||'先定位「'+s.title+'」，看看它在这段代码里承担什么任务。',explain:'对照「'+short+'」。'+(out||s.help),
    quiz:name?quiz('这行把结果赋给哪个变量？',name,'没有赋值','找等号左侧。','左边的 '+name+' 接收右边的结果。'):null}
}
