// History keeps a patch, never a writable copy of a project.
let mapFocus='', recordFocus='', fromRecord=false, runForProject=false
function beginChange(){
  if(busy||page==='preview')return
  if(demoActive()&&!fromRecord){setMode('propose');moveDemo(1);return}
  const request=$('prompt').value
  const historyList=page==='history',exampleRecord=demoActive()&&fromRecord
  const detail=page==='lesson'&&!demoActive()?lesson:null
  const name=detail?steps[step]?.path:''
  const ready=async()=>{
    if(detail){
      if(detail.workspace?project.workspace!==detail.workspace:project.name!==detail.project){
        notice('该记录属于「'+detail.project+'」。请打开原项目，再从记录继续。')
        return
      }
      const disk=await api('read',{name})
      const tab=openFiles.get(name)
      if(tab&&tab.draft!==tab.saved.text)throw Error('该文件有未保存的编辑，请先处理草稿。')
      const start=()=>{
        openFiles.set(name,{saved:disk,draft:disk.text})
        if(file?.name===name)file=disk
        recordFocus=name
        if(new TextEncoder().encode(disk.text).length>18000){
          showRecordEditor(disk)
          notice('文件较大，请先选中需要修改的代码。')
        }
        setMode('propose')
        $('prompt').value=request
        $('prompt').focus()
      }
      if(!detail.workspace||detail.resultSha!==disk.sha){
        modal('核对当前文件','<p>旧记录缺少版本信息，或文件后来有改动。将使用磁盘上的最新内容，原记录保留。</p><b>'+esc(project.name+'/'+name)+'</b><pre class="sourcePeek">'+esc(disk.text)+'</pre>',start,'使用当前版本')
      }else start()
      return
    }
    if(historyList&&page!=='history')await historyPage()
    if(exampleRecord){
      await showProjectMap()
      notice('示例只用于练习。请在当前项目确认要修改的文件。')
    }
    setMode('propose')
    $('prompt').value=request
    $('prompt').focus()
  }
  if(!project){
    choose(ready,detail)
    return
  }
  if(detail&&(detail.workspace?project.workspace!==detail.workspace:project.name!==detail.project)){
    modal('打开原项目','<p>这条记录属于「'+esc(detail.project)+'」。请重新选择原目录。不会把历史差异写入当前项目。</p>',()=>choose(ready,detail),'选择原项目')
  }else task(ready)
}
function showRecordEditor(disk){
  file=disk
  editor(disk.text)
  recordFocus=disk.name
}
function scopeHint(){
  if(page==='history')return mode==='propose'?'项目范围 · '+project?.name+' · 先确认文件':'打开一条记录讲解，或点「改代码」'
  if(page==='lesson'&&mode==='propose'&&recordFocus)return '最新源码 · '+recordFocus+' · 先确认文件'
  if(page==='map'||page==='projectReview'||(project&&page==='home'))
    return project?'项目范围 · '+(mapFocus||project.name)+' · 先确认文件':'请先打开项目'
  if(page==='edit'&&mode==='propose'&&recordFocus)return '项目范围 · 优先 '+recordFocus+' · 先确认文件'
  return ''
}
async function confirmFiles(question,selection,writing,focus){
  const exclude=[...openFiles.entries()].filter(([,t])=>t.draft!==t.saved.text).map(([name])=>name)
  const args={question,exclude,focus,...selection}
  const data=await api('candidates',args)
  const rows=data.files
  if(recordFocus&&!rows.some(r=>r.name===recordFocus))
    throw Error('记录对应文件无法整份发送。请打开当前文件，选中相关代码。')
  const explicit=rows.find(r=>question.toLowerCase().includes(base(r.name).toLowerCase()))
  const first=rows.findIndex(r=>r.name===(recordFocus||explicit?.name||focus))
  const list=rows.map((r,i)=>'<div class="candidate"><label><input type="checkbox" data-pick="'+i+'" '+(i===(first<0?0:first)?'checked':'')+'><span>'+esc(r.name)+'</span><small>'+r.text.length+' 字符</small></label><details><summary>查看原文</summary><pre class="sourcePeek">'+esc(r.text)+'</pre></details></div>').join('')
  modal(writing?'确认修改范围':'确认讲解范围','<p class="requestText">'+esc(question)+'</p><p>仅将问题、勾选的相对路径及完整源码发送给 Codex。请检查是否包含公司机密。未保存的文件已排除。</p>'+
    (focus&&first<0?'<p>当前文件未入选，可能过大、含敏感内容或有草稿。</p>':'')+
    '<div class="pickList">'+list+'</div><small id="pickCount"></small>',()=>{
      const selected=Object.create(null)
      for(const i of picked())selected[rows[i].name]=rows[i].sha
      task(async()=>{
        const result=await api(writing?'project_propose':'project_ask',{...args,workspace:data.workspace,selected})
        if(writing){projectReview(result,question);return}
        $('prompt').value=''
        userMsg(question)
        $('chat').insertAdjacentHTML('beforeend','<small>已参考 '+esc(Object.keys(selected).join('、'))+'</small>')
        answer(result)
      },'正在等待 Codex…')
    },'确认发送')
  const picked=()=>[...$('body').querySelectorAll('[data-pick]:checked')].map(b=>+b.dataset.pick)
  const update=()=>{
    const ids=picked()
    $('pickCount').textContent='已选 '+ids.length+' / '+rows.length+' 份文件'
    $('ok').disabled=!ids.length
  }
  $('pickCount').previousElementSibling.onchange=update
  update()
}

function buildIndex(files){
  const symbols=indexProject(files)
  return {files,symbols}
}
function positionAt(name,line){
  navigate(async()=>{
    if(rightTabs.has(name))leftCopies.add(name)
    await edit(name)
    const area=$('code'),lines=area.value.split('\n')
    const offset=lines.slice(0,line-1).reduce((n,x)=>n+x.length+1,0)
    area.focus()
    area.setSelectionRange(offset,offset+(lines[line-1]||'').length)
    area.scrollTop=Math.max(0,(line-3)*(parseFloat(getComputedStyle(area).lineHeight)||21))
    area.dispatchEvent(new Event('scroll'));updateContext()
    if(hasDrafts())notice('导图基于磁盘版本，草稿中的行号可能不同。')
  })
}
function traceSteps(index,start){
  const out=[], {files,symbols}=index
  function walk(d,parents){
    if(out.length>=60)return
    const path=parents.concat(d.name)
    const add=(line,title,tip)=>out.push({path,file:files[d.f].path,line,code:files[d.f].lines[line-1],title,tip})
    add(d.start,'进入 '+d.name,'先看参数和返回类型，预测这个函数会交回什么。')
    let last=d.start
    const lines=files[d.f].lines
    function guards(until){
      for(let n=last+1;n<until&&out.length<55;n++){
        if(/^\s*(require|guard|assert|checkArgument)\b/.test(lines[n-1]))
          add(n,'验证输入','试着代入一个刚好满足条件的值，再代入一个越界的值。哪一个能继续？')
        else if(/^\s*(if|when|switch|catch|except|for|while)\b/.test(lines[n-1]))
          add(n,'检查分支','先判断条件。这里只展示可能的阅读路径，实际运行可能跳过后续步骤。')
      }
    }
    const seen=new Set()
    for(const c of d.calls){
      if(out.length>=56||seen.has(c.name))continue
      seen.add(c.name);guards(c.line);last=c.line
      const follow=c.targets.length===1&&!path.includes(c.name)&&path.length<6
      add(c.line,'调用 '+c.name,follow?'找出传入的值，下一步进入定义。':'存在同名定义、递归或层级较深，停在调用处。')
      if(follow){
        walk(symbols[c.targets[0]],path)
        add(c.line,'回到 '+d.name,'假设调用成功，看看结果被谁接收，或者什么状态变了。')
      }
    }
    for(let i=last;i<=d.end&&out.length<60;i++){
      if(/\breturn\b/.test(lines[i-1])){
        guards(i)
        add(i,'返回值','这一行决定调用方能拿到什么。遇到异常时，路径可能提前结束。')
        return
      }
    }
    guards(d.end+1)
  }
  walk(start,[])
  return out
}
function drawGraph(data){
  const box=$('graph'),{files,symbols}=buildIndex(data.files)
  const label=d=>d.name+' · '+base(files[d.f].path)+' L'+d.start
  const hint='基于已保存源码的静态推测，忽略动态分派和分支条件。分析 '+files.length+' 份文件'+(data.omitted?'，另有 '+data.omitted+' 份未纳入':'')+'。'
  if(!symbols.length){
    box.innerHTML='<p>未识别出可跟读的函数，可从下方目录打开源码。</p><small>'+esc(hint)+'</small>';return
  }
  const ordered=[...symbols].sort((a,b)=>b.calls.length-a.calls.length)
  const preferred=symbols.find(s=>files[s.f].path===file?.name&&(s.calls.length||s.incoming.length))||
    symbols.find(s=>s.name==='main'&&s.calls.length)||ordered[0]
  box.innerHTML='<div class="row"><b>函数调用图</b><span class="grow"></span><small>'+symbols.length+' 个函数</small></div>'+
    '<select id="symbolSelect" aria-label="选择要读的函数">'+ordered.map(d=>'<option value="'+d.id+'">'+esc(label(d))+'</option>').join('')+'</select>'+
    '<div id="edges"></div><div id="trace"></div><small>'+esc(hint)+'</small>'
  function render(id){
    $('symbolSelect').value=id
    const d=symbols[id]
    mapFocus=files[d.f].path;updateContext()
    const branch=(ids,empty)=>[...new Set(ids)].slice(0,16).map(i=>'<button class="edge" data-symbol="'+i+'">'+esc(label(symbols[i]))+'</button>').join('')||'<small>'+empty+'</small>'
    $('edges').innerHTML='<div class="edgeRow"><small>谁调用它</small><div>'+branch(d.incoming.map(r=>r.id),'未找到唯一调用方')+'</div></div>'+
      '<div class="edgeRow"><small>↓ 当前函数</small><button id="jumpDef" class="primary" title="'+esc(mapFocus)+'">'+esc(label(d))+' ↗</button></div>'+
      '<div class="edgeRow"><small>↓ 它调用谁</small><div>'+branch(d.calls.flatMap(c=>c.targets),'未发现项目内调用')+'</div></div>'
    $('jumpDef').onclick=()=>positionAt(files[d.f].path,d.start)
    for(const b of $('edges').querySelectorAll('[data-symbol]'))b.onclick=()=>render(+b.dataset.symbol)
    const trace=traceSteps({files,symbols},d)
    function moveTo(i){
      const v=trace[i]
      mapFocus=v.file;updateContext()
      $('trace').innerHTML='<div class="row"><b>单步跟读</b><small>'+ (i+1)+' / '+trace.length+'</small><span class="grow"></span><button id="traceBack" '+(i?'':'disabled')+'>上一步</button><button class="line" id="traceNext" '+(trace.length===1?'disabled':'')+'>'+(i===trace.length-1?'从头读':'下一步 →')+'</button></div>'+
        '<div class="stack">'+v.path.map(esc).join(' → ')+'</div><b>'+esc(v.title)+'</b><pre class="sourcePeek">'+esc(v.code.trim())+'</pre><p>'+esc(v.tip)+'</p><button id="traceJump">'+esc(v.file)+' · L'+v.line+' ↗</button>'
      $('traceJump').onclick=()=>positionAt(v.file,v.line)
      $('traceBack').onclick=()=>moveTo(i-1)
      $('traceNext').onclick=()=>moveTo((i+1)%trace.length)
    }
    moveTo(0)
  }
  $('symbolSelect').onchange=e=>render(+e.target.value)
  render(preferred.id)
}

function impactSet(rows,q,items){
  const locations=new Map()
  const names=new Set(),callers=new Set(),tests=new Set(),needed=new Set([q.name])
  const current=rows.find(f=>f.path===q.name)
  if(!current)return {names,callers,tests,needed}
  const stem=name=>base(name).replace(/\.[^.]+$/,'').toLowerCase().replace(/^(?:test|spec)_?/,'').replace(/_?(?:test|spec)s?$/,'')
  for(const phase of ['before','after']){
    const files=rows.map(r=>({...r,text:r===current&&phase==='after'?q.text:r.text}))
    const {symbols}=buildIndex(files)
    const affected=new Set(symbols.filter(d=>files[d.f].path===q.name&&items.some(s=>s.block[phase].some(l=>l.n>=d.start&&l.n<=d.end))))
    if(!affected.size)for(const d of symbols)if(files[d.f].path===q.name)affected.add(d)
    for(const d of affected){
      if(files[d.f].path===q.name)names.add(d.name)
      for(const c of d.incoming){
        const parent=symbols[c.id],p=files[parent.f].path
        if(p!==q.name){
          const caller=p+' · '+parent.name
          if(!locations.has(caller))locations.set(caller,new Set())
          locations.get(caller).add(c.line)
        }
        affected.add(parent)
        if(files[parent.f].kind==='test')tests.add(p)
      }
    }
    for(const f of files)if(f.kind==='test'&&f.path.split('.').pop()===q.name.split('.').pop()&&
      (f.path===q.name||stem(f.path)===stem(q.name)||[...names].some(n=>n!=='main'&&f.text.includes(n+'('))))tests.add(f.path)
    for(const p of tests)needed.add(p)
    for(const p of needed){
      for(const d of files.find(f=>f.path===p)?.defs||[]){
        for(const c of d.calls)if(c.targets.length===1){
          const target=files[symbols[c.targets[0]].f]
          if(target.kind!=='test')needed.add(target.path)
        }
      }
    }
    // Include simple Kotlin class references and Python module imports in the test copy.
    const byStem=new Map()
    for(const f of files)byStem.set(base(f.path).split('.')[0],f.path)
    for(const p of needed){
      const f=files.find(f=>f.path===p)
      if(!f)continue
      for(const m of f.text.matchAll(/\b(?:from\s+|import\s+)([\w.]+)|\b([A-Z]\w*)\s*\(/g)){
        const target=byStem.get((m[1]||m[2]).split('.').pop())
        if(target&&target.endsWith('.'+q.name.split('.').pop())&&files.find(x=>x.path===target).kind!=='test')needed.add(target)
      }
    }
  }
  for(const [caller,lines] of locations){
    const points=[...lines].sort((a,b)=>a-b)
    callers.add(caller+' L'+points.slice(0,6).join(', ')+(points.length>6?' 等 '+points.length+' 处':''))
  }
  return {names,callers,tests,needed}
}
async function renderImpact(q,items){
  const data=await api('sources',{focus:q.name})
  const {names,callers,tests,needed}=impactSet(data.files,q,items)
  const list=(s,fallback)=>esc([...s].slice(0,10).join('、')||fallback)+(s.size>10?' 等 '+s.size+' 项':'')
  const sources=Object.fromEntries(data.files.filter(f=>needed.has(f.path)&&f.path.endsWith('.'+q.name.split('.').pop())).map(f=>[f.path,f.sha]))
  const supported=/\.(kt|py)$/.test(q.name)&&tests.size&&sources[q.name]&&Object.keys(sources).length<=30
  const dirtyFiles=Object.keys(sources).filter(n=>n!==q.name&&openFiles.has(n)&&openFiles.get(n).draft!==openFiles.get(n).saved.text)
  const runnable=supported&&!dirtyFiles.length
  const reason=dirtyFiles.length?'关联文件有草稿，请先保存。':!tests.size?'未定位到关联测试，建议补充边界用例。':'请在原工程验证。内置运行支持小型 Kotlin 练习与 Python unittest。'
  $('impact').innerHTML='<div class="row"><b>修改影响</b><span class="grow"></span><small>本地静态分析</small></div>'+
    '<p>涉及函数　'+list(names,'未识别')+'</p><p>可能影响　'+list(callers,'未定位到调用方')+'</p><p>关联测试　'+list(tests,'未找到')+'</p>'+
    '<small>按前后两版的调用和文件名查找，可能遗漏动态调用。'+(data.omitted?data.omitted+' 份文件未分析。':'')+'</small>'+
    (runnable?'<div class="row"><button class="line" id="runPreview">运行关联测试</button><small>只检查当前预览及磁盘依赖</small></div>':'')+
    '<div id="checkResult" role="status">'+(runnable?'尚未运行。':esc(reason))+'</div>'
  if(!runnable)return
  async function run(){
    $('accept').disabled=true
    $('checkResult').textContent='正在临时副本中检查…'
    try{
      const result=await api('check_preview',{name:q.name,sha:q.sha,text:q.text,sources,approved:true})
      $('checkResult').innerHTML='<b>'+(result.ok?'通过':'未通过')+' · '+esc(result.summary)+'</b><pre class="sourcePeek">'+esc(result.output)+'</pre>'
      $('chat').innerHTML='<h3>预览检查</h3><p>'+esc(result.summary)+'</p><p>只有应用后才会写入当前文件。</p>'
      pending.failed=!result.ok
      $('accept').textContent=result.ok?'应用修改并学习':'检查未通过 · 仍要应用'
    }catch(e){$('checkResult').textContent='没有完成验证。'+e.message;runForProject=false}
    finally{$('accept').disabled=false}
  }
  $('runPreview').onclick=()=>{if(!busy)modal('运行本地测试','<p>只对可信代码运行。测试将在临时副本中以当前用户权限执行，可能访问网络或其他文件。不会自动安装依赖。</p><pre class="sourcePeek">'+esc(Object.keys(sources).join('\n'))+'</pre><label><input type="checkbox" id="autoRun"> 本次打开此项目期间，自动运行后续预览的关联测试</label>',()=>{
    runForProject=$('autoRun').checked;task(run,'正在运行关联测试…')
  },'运行测试')}
  if(runForProject)await run()
}

function addPractice(s,demo=false){
  const root=document.querySelector('.lesson')
  if(!root||!s)return
  const box=document.createElement('section')
  box.className='practice'
  root.append(box)
  const old=s.block.before.map(x=>x.text.trim()).filter(Boolean)
  const now=s.block.after.map(x=>x.text.trim()).filter(Boolean)
  const text=now.join(' ')
  const topic=demo?'边界条件':/\b(require|if|assert|check|throw|raise|guard)\b/.test(text)?'边界条件':
    /\breturn\b/.test(text)?'计算与返回值':/\w+\(/.test(text)?'调用关系':'修改影响'
  const quiz=demo?'只买几件时，旧算法也能算出正确总价？':s.note?.question||describeChange(s.block)[2]
  const hint=demo?'单价是 3 元。比较 3 和 3 × 数量。':'先找输入和条件，再对照增删行，想一个能让两版结果不同的例子。'
  const reference=demo?'只买 1 件时，两版都返回 3 元。买 2 件时，新版才会返回 6 元。':
    s.note?.example||s.note?.new||describeChange(s.block)[1]
  const changed=now.find(x=>!old.includes(x)),removed=old.find(x=>!now.includes(x))
  const limit=text.match(/\brequire\(\s*([\w.]+)\s*>=\s*(-?\d+)\s*\)/)
  const boundary=!demo&&limit&&Number.isSafeInteger(Number(limit[2]))&&Math.abs(Number(limit[2]))<1e12
  const pick=demo||boundary||changed&&removed
  const choices=demo?['2 件','1 件','3 件']:[removed,changed]
  if(boundary)choices.splice(0,2,...[-1,0,1].map(i=>String(Number(limit[2])+i)))
  const correctAnswer=demo?'1 件':boundary?String(Number(limit[2])):changed
  if(!demo&&pick&&lesson.id%2===0)choices.reverse()
  box.innerHTML='<div class="row"><b>理解自测</b><small>'+topic+'</small></div><p>'+esc(quiz)+'</p>'+
    '<details><summary>给我一个提示</summary><p>'+esc(hint)+'</p></details>'+
    (demo?'':'<textarea aria-label="我的理解" placeholder="用自己的话说说，改动会怎样影响结果？"></textarea><details><summary>核对思路</summary><p>'+esc(reference)+'</p></details>')+
    (pick?(demo?'':boundary?'<p>单看这条限制，'+esc(limit[1])+' 最小可以是多少？</p>':'<p>再确认一下，哪一行出现在修改后？</p>')+choices.map((v,i)=>'<button class="line" data-answer="'+i+'">'+esc(v)+'</button>').join(''):
    '<p>对照提示后，你能独立解释这次改动吗？</p><button class="line" data-answer="0">还需练习</button><button class="line" data-answer="1">可以解释</button>')+
    '<div role="status" class="feedback"></div>'
  for(const b of box.querySelectorAll('[data-answer]'))b.onclick=()=>task(async()=>{
    const correct=pick?choices[+b.dataset.answer]===correctAnswer:b.dataset.answer==='1'
    await api('attempt',{id:lesson.id,step,topic,correct})
    const detail=boundary?'大于等于允许取到边界值 '+correctAnswer+'。':reference
    box.querySelector('.feedback').textContent=correct?(pick?'答对了。':'已记录自评。')+detail:'再想想。'+hint
    if(correct)for(const k of box.querySelectorAll('button'))k.disabled=true
    else b.disabled=true
  })
}
async function studyStats(){
  const topics=await api('insights')
  const total=hist.length,done=hist.filter(h=>h.done).length
  $('insights').innerHTML='<div class="row"><b>已读 '+done+' / '+total+' 课</b><progress value="'+done+'" max="'+Math.max(total,1)+'"></progress></div>'+
    (topics.length?'<p>按答错或自评需要练习的次数排序，含重试。</p>'+topics.map(t=>'<div class="row"><span>'+esc(t.topic)+'</span><small>通过 '+t.good+' / '+t.total+' 次</small><span class="grow"></span>'+(t.review?'<button class="line" data-topic="'+esc(t.topic)+'" data-id="'+t.review+'">复习难点</button>':'')+'</div>').join(''):'<p>完成课程中的自测后，这里会按知识点列出需要复习的内容。</p>')
  $('insights').onclick=e=>{
    const b=e.target.closest('[data-id]')
    if(!b)return
    const topic=topics.find(t=>t.topic===b.dataset.topic)
    navigate(()=>load(+b.dataset.id,true,topic?.reviewStep))
  }
}
