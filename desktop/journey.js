// A run is an ordered list of events. Adjacent events share a card when they
// explain one operation. A card never groups visits from different invocations.
function runEntries(files,symbols){
  const options=[]
  // A function with no known caller is not necessarily a program entry.
  for(const d of symbols){
    if(d.name==='main'&&!files[d.f].parseFailed)options.push({...d,priority:0,entry:true,key:files[d.f].path+'#'+d.start+'#'+d.name})
  }
  const defs=new Map()
  for(const d of symbols){
    if(!defs.has(d.name))defs.set(d.name,[])
    defs.get(d.name).push(d.id)
  }
  // Top-level script entry points. Never import or evaluate the user's code.
  files.forEach((f,i)=>{
    if(f.parseFailed)return
    const ext=f.path.split('.').pop().toLowerCase()
    if(!/^(py|js|mjs|cjs|ts|jsx|tsx|kts)$/.test(ext))return
    const main=ext==='py'?f.lines.findIndex(l=>/^if\s+__name__\s*==\s*["']__main__["']/.test(l)):-1
    const lines=maskCode(f.text,ext).split('\n'),covered=new Set()
    for(const d of f.defs)for(let n=d.start;n<=d.end;n++)covered.add(n)
    const calls=[]
    let start=-1,end=-1
    for(let n=Math.max(main,0);n<lines.length;n++){
      if(covered.has(n+1)||!lines[n].trim()||/^\s*(?:import |from |export \{|[{};])/.test(lines[n]))continue
      if(start<0)start=n+1
      end=n+1
      for(const m of lines[n].matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)){
        if(defs.has(m[1]))calls.push({name:m[1],line:n+1,targets:defs.get(m[1])})
      }
    }
    if(start<0)return
    const entry=!!f.meta?.script||main>=0||f.kind==='entry'||files.length===1||/^(main|app|index|server|manage)\./i.test(f.path.split('/').at(-1))
    if(!entry)return
    const localMain=options.findIndex(d=>d.f===i&&d.name==='main')
    if(localMain>=0){
      if(main<0&&!calls.some(c=>c.name==='main'))return
      // The script calls main. Offer one path, starting at the script.
      options.splice(localMain,1)
    }
    options.push({name:main>=0?'__main__':'顶层脚本',entry,priority:main>=0?-1:0,
      f:i,id:'script'+i,start,end,calls,key:f.path+'#script',script:true})
  })
  return options.sort((a,b)=>a.priority-b.priority||files[a.f].path.localeCompare(files[b.f].path)||a.start-b.start)
}
function recordedJourney(start,files,record){
  if(start.name!=='main'||files[start.f].path!=='RouteTest.kt')return null
  const source=new Map(files.map(f=>[f.path,f]))
  // Reject stale line numbers and results even if only one dependency changed.
  if(!Object.entries(record.hashes).every(([name,sha])=>source.get(name)?.sha===sha))return null
  const cards=[],events=[]
  let card,round=0,attempt='',error='',outputCount=0
  const make=(title,sub,kind,style='')=>{
    card={title,sub,kind,style,first:events.length,round}
    cards.push(card)
  }
  for(const [file,line,type,value] of record.events){
    let title='',tip='',output=''
    switch(type){
      case 'start':
        make('开始 · main()','RouteTest.kt','root','origin')
        title='程序从 main() 开始';tip='一次运行会顺序执行五轮测试。每轮都要返回 main，才会开始下一轮。';break
      case 'call':
        round=Number(value)
        make('第 '+round+' 轮 · runCase','准备测试输入','test')
        title='main 调用第 '+round+' 轮测试';tip='进入 runCase。main 暂停在这一行，等这一轮检查和打印结束。';break
      case 'setup':
        card.sub='输入 ['+value+']'
        title='创建配置和模拟服务';tip='本轮计划的响应依次是 '+value+'。0 在这个练习中表示超时。';break
      case 'expect':
        title='登记 '+value.replace('=',' 的响应 ');tip='FakeServer.expect 把约定加入队列，真正的请求还没有发生。';break
      case 'route':
        make('调用 askModel','查找候选模型','source')
        title='把请求交给路由函数';tip='runCase 等待返回值。askModel 接收配置、模拟服务和用途 '+value+'。';break
      case 'config':
        title='向 Config 请求模型列表';tip='调用 modelsFor，根据 '+value+' 查找可选模型。';break
      case 'lookup':
        title='modelsFor 命中 match';tip='从 Config.kt 返回这轮可选的模型列表。';break
      case 'choices':
        card.sub='modelsFor → '+value
        title='拿到候选模型 '+value;tip='回到 Router.kt，从第一个模型开始尝试。';break
      case 'request':
        attempt=value
        if(value==='A')make('请求模型 A','','source')
        title='调用 send('+value+')';tip='进入 FakeServer.kt，取出本轮为 '+value+' 预设的结果。';break
      case 'response':{
        const code=value.split('=')[1]
        const status=code==='0'?'超时':code==='200'?'成功':code
        title=attempt+(code==='0'?' 请求超时':code==='200'?' 请求成功':' 返回 '+status)
        card.title+=attempt==='A'?' · '+status:''
        card.sub=attempt==='A'?'send(A)':'切换至 B · '+status
        tip='本次模拟结果为 '+code+'。'+(code==='200'?'可以正常返回 OK。':'下一步会抛出 Failure。')
        break
      }
      case 'raise':
        title='抛出 Failure('+value+')';tip='send 这次没有返回正常结果，控制权交给外层异常处理。';break
      case 'failure':
        error=value;title='路由函数捕获 '+value;tip='计算 canSwitch，检查错误类型是否允许重试。';break
      case 'decision':
        title=value==='true'?'允许重试，继续到 B':'本次不再重试'
        tip=value==='true'?'错误允许切换，而且清单里还有 B。':attempt==='B'?'B 已经是最后一项，没有下一个模型。':'错误 '+error+' 不允许切换，即使还有 B 也停止。'
        card.kind=value==='true'?'config':'warn'
        if(value==='false')card.sub=attempt==='B'?'B · '+error+'，候选用尽':'不允许切换'
        break
      case 'stop':
        title='向上抛出 '+value;tip='离开 askModel，由调用方 runCase 接住异常。';break
      case 'caught':
        title='转成 STOP '+value;tip='错误已被测试捕获。这一轮还要核对结果，整个程序会继续。';break
      case 'ok':
        title='send 返回 OK';tip='FakeServer 把成功结果交回 Router.kt。';break
      case 'return':
        title='askModel 返回 OK';tip='结束循环，将结果交还给 RouteTest.kt 的 runCase。';break
      case 'check':
        make('验证并打印',value,'entry')
        title='核对结果 '+value;tip='检查返回值与这轮的预期一致。STOP 也是本例允许的预期结果。';break
      case 'verify':
        title='确认请求已完成 '+value;tip='verify 确认这轮预先安排的响应已全部用完。';break
      case 'output':
        output=value;card.sub=value;outputCount++
        title='打印第 '+outputCount+' 行';tip='控制台输出 '+value;break
      case 'resume':
        title='第 '+value+' 轮返回 main';tip=round===5?'五轮都已结束，准备退出。':'这次 runCase 已完成。main 接着调用下一轮。';break
      case 'end':
        make('结束 · main()','5 轮验证全部通过','root','origin')
        title='程序正常结束';tip='五轮都已打印结果。STOP 503 和 STOP 401 是预期输出，程序没有崩溃。';break
      default:throw Error('无法识别记录中的步骤。')
    }
    events.push({file,line,code:source.get(file).lines[line-1],title,tip,type,branch:type==='decision'?(value==='true'?'retry':attempt==='B'?'exhausted':'blocked'):null,output,round,card:cards.length-1})
  }
  return {cards,events,recorded:true,caption:'实测记录 · 5 轮 · 4 个文件'}
}

// In e.g. save(fetch()) the inner call completes first. Match the closing
// parentheses on a single masked line and preserve lexical order if incomplete.
function runCallOrder(line,calls){
  if(calls.length<2)return calls
  const stack=[],ordered=[]
  let i=0
  for(const m of line.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(|[()]/g)){
    if(m[0]===')'){
      const call=stack.pop()
      if(call)ordered.push(call)
    }else stack.push(m[1]&&calls[i]?.name===m[1]?calls[i++]:null)
  }
  return ordered.length===calls.length?ordered:calls
}

// Source-only fallback. A linear reading path is not a runtime trace.
// Keep each call site (even repeated calls) and return to its original caller.
function sourceJourney(start,files,symbols){
  const events=[],notes=new Set(),visited=new Set()
  const masks=new Map(),declarations=new Map()
  const max=300
  let limited=false
  function add(d,line,title,tip,kind='source',style=''){
    if(events.length>=max){limited=true;return}
    const f=files[d.f]
    visited.add(f.path)
    events.push({file:f.path,line,code:f.lines[line-1]||'',title,tip,kind,style,fn:d.name})
  }
  function visit(d,stack){
    if(limited)return
    const outer=!stack.length, f=files[d.f], next=stack.concat(d.id)
    const entry=outer?'程序入口 · ':'进入 '
    add(d,d.start,entry+d.name,outer?'按已保存源码依次阅读，实际运行取决于输入、分支和异步调度。':'从 '+stack.map(i=>symbols[i]?.name||'脚本').at(-1)+' 进入 '+d.name+'。',outer?'root':'source',outer?'origin':'')
    const sites=new Map()
    for(const call of d.calls){
      if(!sites.has(call.line))sites.set(call.line,[])
      sites.get(call.line).push(call)
    }
    if(!masks.has(f)){
      masks.set(f,maskCode(f.text,f.path.split('.').pop().toLowerCase()).split(/\r?\n/))
      declarations.set(f,new Map(f.defs.map(item=>[item.start,item])))
    }
    const lines=masks.get(f),defs=declarations.get(f)
    let last=d.start
    for(let n=d.start;n<=d.end&&!limited;n++){
      const line=lines[n-1].trim()
      if(!line||/^(?:\/\/|#|\/\*|\*|[{};]$)/.test(line))continue
      const other=defs.get(n)
      if(other&&other.id!==d.id&&other.end<=d.end){n=other.end;continue}
      last=n
      const condition=line.match(/^(?:}\s*)?(if|else|switch|when|while|for|catch|except|require|guard|assert)\b/)
      if(condition)add(d,n,'判断 · '+condition[1],'请核对条件。下面按源码顺序列出候选路径，未判断分支是否真的执行。','config')
      const calls=runCallOrder(line,sites.get(n)||[])
      for(const c of calls){
        if(limited)break
        const target=c.targets.length===1?symbols[c.targets[0]]:null
        if(!target||next.includes(target.id)||next.length>=18){
          const why=!target?'存在同名定义':next.includes(target.id)?'递归调用':'超过 18 层'
          notes.add(why);add(d,n,'未展开 '+c.name,why+'，保留调用位置，未推断内部执行。','warn');continue
        }
        add(d,n,'调用 '+c.name,'从 '+d.name+' 交给 '+c.name+'，接下来查看它的定义。')
        visit(target,next)
        add(d,n,'回到 '+d.name,'假设 '+c.name+' 正常返回，继续阅读调用方。','entry')
      }
      if(/\b(?:println|print|console\.log|printf|writeLine)\s*\(/.test(line))
        add(d,n,'输出结果','查看输出表达式。这里没有执行项目，无法确定实际值。','entry')
      else if(/\b(?:return|throw|raise)\b/.test(line)){
        const fail=/\b(?:throw|raise)\b/.test(line)
        add(d,n,fail?'可能抛出异常':'返回表达式',fail?'发生异常时将离开当前路径。':'查看返回值如何交给调用方。','config')
      }else if(!calls.length&&!condition&&n!==d.start&&/^(?:val |var |let |const |\w+\s*=)/.test(line))
        add(d,n,'准备数据','查看变量赋值及后续用途。','other')
    }
    if(outer&&!limited)add(d,last,'入口函数结束 · '+d.name,'已回到起点函数的末尾。这里只展示可解析的源码路径。','root','origin')
  }
  visit(start,[])
  if(limited){
    notes.add('已截断')
    events.push({...events.at(-1),title:'达到展示上限',kind:'warn',tip:'已显示 300 个关键点，剩余路径未展开。'})
  }
  // Keep the overall graph legible while retaining every step in the player.
  const cards=[],chunk=Math.max(1,Math.ceil((events.length-2)/22))
  events.forEach((e,i)=>{
    if(i===0||i===events.length-1||(i-1)%chunk===0){
      cards.push({title:e.title,sub:e.file.split('/').at(-1)+' · L'+e.line,kind:e.kind,style:e.style,first:i})
    }else{
      const card=cards.at(-1)
      card.sub='步骤 '+(card.first+1)+'–'+(i+1)+' · '+card.sub.split(' · ')[1]
    }
    e.card=cards.length-1
  })
  return {cards,events,recorded:false,caption:'静态推测 · '+visited.size+' 个文件'+(notes.size?' · 部分未展开':'')}
}
