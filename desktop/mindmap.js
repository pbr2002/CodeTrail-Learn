// Offline project maps. Only numeric geometry and palette constants enter the SVG.
// Names and code are always rendered as text.
let disposeMap=null,mapBookmark=null,previewMapFile=null
function drawGraph(data,projectData,coverageActions){
  const {files,symbols}=buildIndex(data.files)
  const byPath=new Map(files.map(f=>[f.path,f]))
  const jsCache=new Map()
  function indexedJS(file){
    if(!jsCache.has(file.path))jsCache.set(file.path,javascriptFlow(file))
    return jsCache.get(file.path)
  }
  const palette={source:'#3164c4',entry:'#097761',test:'#8960ba',config:'#ad6216',doc:'#087d78',other:'#636976',root:'#202532',warn:'#b6433e'}
  const classIcons={
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
    source:'M7 6l-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',
    test:'M9 3h6m-5 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
    config:'M3 8h6m4 0h8M3 16h11m4 0h3M9 5v6m8 2v6',
    doc:'M5 3h10l4 4v14H5zM9 11h6m-6 5h6',
    entry:'M6 4l13 8-13 8z',other:'M4 4h16v16H4z',
    root:'M3 5h7l2 3h9v12H3zM3 10h18',
    panel:'M3 4h18v16H3zM9 4v16',
    expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
    fit:'M4 8V5h3m10 0h3v3m0 8v3h-3M7 19H4v-3M9 9h6v6H9z'
  }
  const cover=data.coverage
  const failed=files.filter(f=>f.parseFailed)
  const badge=(failed.length?'已读取 ':'已分析 ')+cover.included+' / '+cover.candidateCount+' 份源码'+(cover.more||cover.offset?' · 分批':'')+(failed.length?' · '+failed.length+' 份解析失败':'')
  const mark=k=>'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+classIcons[k]+'"/></svg>'
  const entries=runEntries(files,symbols)
  const knowledge=mapKnowledge(data,symbols,entries,indexedJS)
  data.report=knowledge.report
  const box=$('graph')
  const control=(id,title,content)=>'<button id="'+id+'" aria-label="'+title+'" title="'+title+'">'+content+'</button>'
  $('desk').classList.add('mapSpace')
  box.innerHTML='<div class="mapBar">'+control('mapPanel','显示文件栏',mark('panel'))+'<div class="mapViews" aria-label="导图主视图">'+
    control('features','功能架构','功能架构')+control('atlasRoute','学习路线','学习路线')+
    '</div><span class="grow"></span>'+control('atlasSearch','搜索文件、函数和功能',mark('search'))+
    control('mapChat','收起 Codex','收起 Codex')+control('compareCode','对照源码',mark('source'))+control('reloadMap','重新扫描',icon('refresh'))+control('wideMap','展开画布',mark('expand'))+'</div>'+
    '<div class="mapSub"><div id="mapName"></div><small id="mapInfo"></small>'+
    '<span id="coverageSource"'+(!cover.scope&&!cover.only?' hidden':'')+'>'+esc(cover.only?base(cover.only):cover.scope||'整个项目')+'</span>'+
    control('mapCoverage','查看源码覆盖情况并选择目录',esc(badge)+' ▾')+'</div>'+
    '<div id="routeGoal" hidden></div>'+
    '<div id="mapStage" tabindex="0" aria-label="图形画布，可拖动，用加减键缩放，按 0 适应窗口"><div id="mapWorld"></div>'+
    '<div class="mapZoom">'+control('zoomOut','缩小','−')+control('zoomLabel','恢复原始大小','100%')+control('zoomIn','放大','+')+control('fitMap','适应窗口',mark('fit'))+'</div></div>'+
    '<div id="mapDetails"></div>'
  const stage=$('mapStage'),world=$('mapWorld'),details=$('mapDetails')
  $('atlasSearch').hidden=!knowledge.groups.size
  $('mapCoverage').onclick=coverageActions.openCoverage
  if(failed.length)$('mapCoverage').title='未能解析，已跳过入口识别：'+failed.map(f=>f.path).join('、')
  let view=4,selected=null,wide=false
  let scale=1,dx=0,dy=0,nodes=[],links=[],labels=[],bounds,drag=null
  // Reading is independent of the workbench editor. Keep the graph and its
  // reading position mounted while the left hand pane follows each step.
  const pair=$('mapPair'),pane=$('mapSource'),grip=$('mapGrip'),body=$('mapLines')
  let mounted=true,request=0,displayed='',activeLine=1,activeEnd=1,location=null
  function setChat(show){
    $('desk').classList.toggle('readingPair',!show)
    const label=show?'收起 Codex':'显示 Codex'
    $('mapChat').textContent=label
    $('mapChat').title=label
    $('mapChat').setAttribute('aria-label',label)
    $('mapChat').setAttribute('aria-pressed',String(show))
  }
  setChat(true)
  $('mapChat').onclick=()=>setChat($('desk').classList.contains('readingPair'))
  function closeSource(){
    request++
    remember()
    pane.hidden=grip.hidden=true
    $('compareCode').setAttribute('aria-pressed','false')
  }
  async function preview(name,line=1,end=line){
    if(!name||!mounted)return
    const token=++request
    pane.hidden=grip.hidden=false
    $('compareCode').setAttribute('aria-pressed','true')
    $('sourceName').textContent=name
    $('sourceName').title=name
    $('sourceAnalyse').hidden=byPath.has(name)||cover.only===name||!(/\.(py|java|kt|kts|ts|tsx|js|jsx|swift|go|mjs|cjs)$/i.test(name))
    $('sourceEdit').disabled=true
    if(displayed!==name){
      displayed=''
      $('sourcePos').textContent=''
      body.textContent='正在读取…'
      try{
        const f=byPath.get(name)||await api('read',{name})
        if(!mounted||token!==request)return
        const lines=f.lines||f.text.split(/\r?\n/)
        body.innerHTML=lines.map((text,i)=>'<div class="sourceRow" data-line="'+(i+1)+'"><code>'+syntax(text).slice(0,-1)+'</code></div>').join('')
        displayed=name
        body.scrollTop=body.scrollLeft=0
      }catch(e){
        if(mounted&&token===request)body.textContent=e.message||'无法读取此文件'
        return
      }
    }
    line=Math.max(1,Math.min(Number(line)||1,body.children.length))
    end=Number.isInteger(end)?Math.max(line,Math.min(end,body.children.length)):line
    activeLine=line;activeEnd=end;remember()
    setFocus(name)
    $('sourceEdit').disabled=false
    $('sourcePos').textContent='L'+line+(end>line?'–L'+end:'')+' · 已保存版本'
    body.querySelectorAll('.currentLine,.currentRange').forEach(r=>r.classList.remove('currentLine','currentRange'))
    const row=body.children[line-1]
    if(!row)return
    row.classList.add('currentLine')
    for(let i=line;i<end;i++)body.children[i].classList.add('currentRange')
    const y=row.offsetTop-body.scrollTop
    if(y<28||y+row.offsetHeight>body.clientHeight-28)body.scrollTop=row.offsetTop-body.clientHeight*.36
  }
  function follow(name,line){
    location={name,line}
    if(!pane.hidden)preview(name,line)
  }
  function compare(){
    if(location?.name)preview(location.name,location.line,location.end)
    else if(files.length)preview(files[0].path)
  }
  $('compareCode').onclick=()=>pane.hidden?compare():closeSource()
  $('sourceClose').onclick=closeSource
  $('sourceEdit').onclick=()=>{if(displayed)positionAt(displayed,activeLine)}
  $('sourceAnalyse').onclick=()=>{if(displayed)coverageActions.only(displayed)}
  const resizeSource=x=>{
    const percent=Math.max(25,Math.min(65,100*x/pair.clientWidth))
    pair.style.setProperty('--source-width',percent+'%')
    grip.setAttribute('aria-valuenow',Math.round(percent))
  }
  grip.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault()
    grip.setPointerCapture(e.pointerId)
    grip.onpointermove=m=>resizeSource(m.clientX-pair.getBoundingClientRect().left)
  }
  grip.onlostpointercapture=()=>{grip.onpointermove=null}
  grip.ondblclick=()=>resizeSource(pair.clientWidth*.38)
  grip.onkeydown=e=>{
    if(!['ArrowRight','ArrowLeft'].includes(e.key))return
    e.preventDefault()
    resizeSource(pane.clientWidth+(e.key==='ArrowRight'?18:-18))
  }
  previewMapFile=name=>{
    if(view===4&&byPath.has(name)){locate({file:name,line:1});return}
    if(view===0){
      const target=nodes.find(n=>n.file===name)
      if(target)fileDetails(target)
    }
    location={name,line:1}
    setFocus(name)
    preview(name)
  }
  const pages=new Map(),closed=new Set()
  const node=(x,y,w,h,title,sub,kind,style,action,extra={})=>{
    const n={id:nodes.length,x,y,w,h,title,sub,kind,style,action,...extra}
    nodes.push(n);return n
  }
  const link=(a,b,opts={})=>links.push({a,b,...opts})
  function suggestMapQuestion(){
    const step=view===6?routeSteps[routeIndex]:null
    const route=step&&(!displayed||pane.hidden||displayed===step.file)?step:null
    const target=route?.file||mapFocus
    const file=target?base(target):''
    const at=file.length<=24&&!/[\x00-\x1f\u202a-\u202e]/.test(file)?file:''
    const prefix=at?at+' ':''
    if(route){
      const line=displayed===target&&!pane.hidden?activeLine:route.line
      const question=line!==route.line?'这行代码会怎样影响后面的结果？':({
        '去重':'哪些列决定是否重复，重复时保留哪一行？','去除缺失值':'哪些数据会被删掉，能举一行例子吗？',
        '按条件筛选':'正好等于边界值的数据会被保留吗？','读取 Excel':'读的是哪张表，表头是哪一行？',
        '转换数值':'遇到文字或空值时会怎样处理？'
      })[route.title]||{
        '输入':'这里读到的值接下来传给了谁？','条件':'条件成立和不成立时，分别会走哪条路？',
        '循环':'每一轮改变了什么，何时退出循环？','输出':'这个输出值从哪里来？',
        '返回':'返回值交给了谁，什么时候会提前结束？','异常':'什么输入会触发异常，程序如何处理？',
        '处理':'这一步处理前后，数据有什么变化？','事件':'什么操作会触发这个回调？',
        '入口':'程序从这里开始，接着会执行什么？','函数':'这个函数接收什么，返回什么？'
      }[route.type]||'能用例子讲讲这一步如何处理数据吗？'
      mapHint=prefix+'第 '+line+' 行，'+question
    }else{
      mapHint=at?at+' 负责什么功能，和哪些模块有关？':'这个项目有哪些主要功能，分别在哪里实现？'
    }
  }
  function setFocus(name){mapFocus=name||'';suggestMapQuestion();updateContext()}
  function transform(){
    remember()
    world.style.transform='translate('+dx+'px,'+dy+'px) scale('+scale+')'
    $('zoomLabel').textContent=Math.round(100*scale)+'%'
  }
  let detailed=false,scrollable=false
  function fit(full=false){
    if(!stage.clientWidth||!bounds)return
    const {left,right,top,bottom}=bounds
    scale=Math.max(.12,Math.min(1.22,(stage.clientWidth-42)/(right-left),(stage.clientHeight-82)/(bottom-top)))
    if(view===6&&compactRoute&&full!==true)scale=Math.max(scale,Math.min(.79,(stage.clientWidth-18)/(right-left)))
    scrollable=detailed&&full!==true&&(scale<.79||view===6&&scale*(bottom-top)>stage.clientHeight-50)
    if(scrollable)scale=view===6||view===4?Math.min(.86,(stage.clientWidth-16)/(right-left)):Math.min(.94,Math.max(.79,(stage.clientWidth-44)/(right-left)))
    dx=stage.clientWidth/2-(left+right)*scale/2
    dy=(stage.clientHeight-40)/2-(top+bottom)*scale/2
    if(scrollable){
      if((bottom-top)*scale>stage.clientHeight-60)dy=18-top*scale
      if((right-left)*scale>stage.clientWidth-15)dx=stage.clientWidth/2-nodes[0].x*scale
    }
    stage.classList.toggle('scrollGraph',scrollable)
    transform()
  }
  function zoom(next,x=stage.clientWidth/2,y=stage.clientHeight/2){
    next=Math.min(2.8,Math.max(.12,next))
    dx=x-(x-dx)*next/scale;dy=y-(y-dy)*next/scale;scale=next;transform()
  }
  function renderCanvas(){
    const all=nodes.concat(labels)
    bounds={left:Math.min(...all.map(n=>n.x-n.w/2)),right:Math.max(...all.map(n=>n.x+n.w/2)),
      top:Math.min(...all.map(n=>n.y-n.h/2)),bottom:Math.max(...all.map(n=>n.y+n.h/2))}
    // The connector in the stacked layout extends left of the topic buttons.
    if(view===6&&compactRoute)bounds.left=Math.min(bounds.left,-192)
    if(view===4&&layout==='stack')bounds.left=Math.min(bounds.left,78)
    const defs=Object.entries(palette).map(([key,c])=>'<marker id="tip-'+key+'" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="'+c+'"/></marker>').join('')
    const paths=links.map(({a,b,vertical,arrow,dash,kind,path})=>{
      const k=kind||b.kind
      if(!path){
        if(vertical){
          const x=a.x,y=a.y+a.h/2,X=b.x,Y=b.y-b.h/2-2,m=(y+Y)/2
          path='M'+x+' '+y+'C'+x+' '+m+' '+X+' '+m+' '+X+' '+Y
        }else{
          const sign=Math.sign(b.x-a.x)||1
          const x=a.x+sign*a.w/2,X=b.x-sign*(b.w/2+1),m=(x+X)/2
          path='M'+x+' '+a.y+'C'+m+' '+a.y+' '+m+' '+b.y+' '+X+' '+b.y
        }
      }
      return '<path data-link="'+a.id+'-'+b.id+'" d="'+path+'" stroke="'+palette[k]+'" stroke-width="'+(arrow?1.9:2.8)+'" '+(dash?'stroke-dasharray="5 4" ':'')+(arrow?'marker-end="url(#tip-'+k+')"':'')+'/>'
    }).join('')
    const place=n=>'left:'+(n.x-n.w/2)+'px;top:'+(n.y-n.h/2)+'px;width:'+n.w+'px;height:'+n.h+'px;--tone:'+palette[n.kind]
    world.innerHTML='<svg class="mapLines" width="1" height="1" fill="none" aria-hidden="true"><defs>'+defs+'</defs>'+paths+'</svg>'+
      nodes.map(n=>'<button data-node="'+n.id+'" class="mapNode '+n.style+'" style="'+place(n)+'" title="'+esc(n.hint||[n.title,n.sub].filter(Boolean).join(' · '))+'"'+
        (n.file?' data-map-file="'+esc(n.file)+'"':'')+(n.staticType?' data-flow-kind="'+n.staticType+'"':'')+(n.symbol!==undefined?' data-symbol="'+n.symbol+'"':'')+
        (n.chapter!==undefined?' data-chapter="'+n.chapter+'"':'')+
        (n.step!==undefined?' data-step="'+n.step+'"':'')+
        (n.open!==undefined?' aria-expanded="'+n.open+'"':'')+'>'+
        (n.step!==undefined?'<i>'+(n.step+1)+'</i>':'')+
        (n.style==='topic'||n.style==='hub'?mark(n.kind):'')+'<span><b>'+esc(n.title)+'</b>'+(n.sub?'<small>'+esc(n.sub)+'</small>':'')+'</span>'+
        (n.style==='topic'?'<i>'+(n.open?'−':'+')+'</i>':'')+'</button>').join('')+
      labels.map(l=>'<span class="edgeLabel" style="'+place(l)+'">'+esc(l.title)+'</span>').join('')
    for(const b of world.querySelectorAll('[data-node]')){
      const n=nodes[+b.dataset.node]
      b.onclick=()=>{
        if(busy)return
        n.action?.(n)
        if(n.file&&pane.hidden)compare()
      }
      b.onfocus=()=>{
        if(!b.matches(':focus-visible'))return
        const x=dx+scale*n.x,y=dy+scale*n.y
        if(x<0||y<0||x>stage.clientWidth||y>stage.clientHeight){
          dx=stage.clientWidth/2-scale*n.x;dy=stage.clientHeight/2-scale*n.y;transform()
        }
      }
    }
    fit()
  }
  function highlight(n,center=false){
    for(const b of world.querySelectorAll('[data-node]'))b.classList.toggle('selectedNode',+b.dataset.node===n?.id)
    for(const edge of world.querySelectorAll('[data-link]'))edge.classList.toggle('mapHot',edge.dataset.link.split('-').includes(String(n?.id)))
    if(n&&center){
      const x=dx+scale*n.x,y=dy+scale*n.y
      if(x<scale*n.w/2||x>stage.clientWidth-scale*n.w/2||y<scale*n.h/2||y>stage.clientHeight-scale*n.h/2-40){
        dx=stage.clientWidth/2-scale*n.x;dy=(stage.clientHeight-40)/2-scale*n.y;transform()
      }
    }
  }
  function fileDetails(n){
    selected=n?.file||null;setFocus(selected);highlight(n)
    if(selected)follow(selected,1)
    const defs=byPath.get(selected)?.defs||[]
    details.innerHTML=n?'<div class="row"><strong>'+esc(selected)+'</strong></div>'+
      '<div class="mapFuncs">'+defs.map(d=>'<button data-fn="'+d.id+'">'+esc(d.name)+'()</button>').join('')+
      (!byPath.has(n.file)&&['entry','source','test'].includes(n.kind)?'<button id="analyseMapFile">尝试分析此文件</button>':'')+'</div>':
      '<b>'+esc(projectData.name)+'</b><p>点分支折叠或展开，点文件在左侧查看源码和函数。</p>'
    if($('analyseMapFile'))$('analyseMapFile').onclick=()=>coverageActions.only(n.file)
    for(const b of details.querySelectorAll('[data-fn]'))b.onclick=()=>{
      const d=symbols[+b.dataset.fn]
      preview(selected,d.start,d.end)
    }
  }
  function structure(){
    const root=node(0,0,144,64,projectData.name,projectData.count+' 个文件','root','hub',()=>{closed.clear();pages.clear();selected=null;paint(0)})
    const groups=projectData.groups.map(g=>({...g,size:Math.min(g.files.length,5)})).sort((a,b)=>b.size-a.size)
    const sides=[[],[]],heights=[0,0]
    for(const g of groups){
      const side=heights[0]<=heights[1]?0:1
      sides[side].push(g);heights[side]+=g.size+1
    }
    for(const [index,items] of sides.entries()){
      const sign=index?1:-1
      let y=0
      const start=nodes.length
      for(const g of items){
        const open=!closed.has(g.kind),page=pages.get(g.kind)||0
        const paths=open?g.files.slice(page*5,page*5+5):[]
        const more=paths.length&&g.files.length>5
        const height=Math.max(1,paths.length+Number(more))*76
        const topic=node(sign*185,y+height/2,150,52,g.label+'  '+g.files.length,'',g.kind,'topic',()=>{
          if(open)closed.add(g.kind);else closed.delete(g.kind)
          paint(0)
        },{open})
        link(root,topic)
        for(const [i,path] of paths.entries()){
          const defs=byPath.get(path)?.defs||[]
          const sub=defs.length?defs.slice(0,2).map(d=>d.name).join(' · ')+(defs.length>2?' …':''):
            (path.includes('/')?path.slice(0,path.lastIndexOf('/')):path.split('.').pop().toUpperCase())
          const leaf=node(sign*397,y+38+i*76,190,57,base(path),sub,g.kind,'leaf',fileDetails,{file:path,hint:path})
          link(topic,leaf)
        }
        if(more){
          const pagesCount=Math.ceil(g.files.length/5)
          link(topic,node(sign*397,y+height-38,160,38,'下一组  '+(page+1)+' / '+pagesCount,'',g.kind,'more',()=>{
            pages.set(g.kind,(page+1)%pagesCount);paint(0)
          }))
        }
        y+=height+84
      }
      for(const n of nodes.slice(start))n.y-=(y-84)/2
    }
    renderCanvas()
    fileDetails(nodes.find(n=>n.file===selected))
  }
  const signature=JSON.stringify(files.map(f=>[f.path,f.sha]).sort(([a],[b])=>a.localeCompare(b)))
  const saved=mapBookmark?.project===project&&mapBookmark.signature===signature?mapBookmark:null
  function entryControl(entry){
    if(!entry)return null
    const file=files[entry.f]
    if(file.flow){
      if(entry.script)return {name:entry.name,line:entry.start,body:file.flow.script}
      return file.flow.functions.find(f=>f.line===entry.start&&f.name===entry.name)||null
    }
    const js=indexedJS(file)
    if(js){
      if(entry.script)return {name:entry.name,line:js.start,body:js.script}
      return js.functions.find(f=>f.line===entry.start&&f.name===entry.name)||null
    }
    return /\.(?:kts?|java|c|cpp|cc|cs|cxx)$/i.test(file.path)&&!entry.script?kotlinFlow(file,entry):null
  }
  function localTarget(file, name, current){
    if(file.flow){
      const candidates=file.flow.functions.filter(f=>f.name===name&&f.line!==current.line)
        .map(model=>({file,model}))
      const [binding,member]=name.split('.')
      for(const imp of file.flow.imports.filter(imp=>imp.name===binding&&Boolean(imp.member)!==Boolean(member))){
        const folder=file.path.split('/').slice(0,-1)
        if(imp.level>folder.length+1)continue
        const prefix=imp.level?folder.slice(0,folder.length-(imp.level-1)):[]
        const path=prefix.concat(imp.module?imp.module.split('.'):[]).join('/')
        const moduleFiles=[path+'.py',path?path+'/__init__.py':'__init__.py'].map(p=>byPath.get(p)).filter(Boolean)
        for(const dest of moduleFiles)
          for(const model of dest.flow?.functions||[])
            if(model.name===(imp.member||member))candidates.push({file:dest,model})
      }
      return candidates.length===1?candidates[0]:null
    }
    const js=indexedJS(file)
    if(js){
      const candidates=js.functions.filter(f=>f.name===name&&f.line!==current.line).map(model=>({file,model}))
      for(const imp of js.imports.filter(item=>item.name===name)){
        const parts=file.path.split('/').slice(0,-1)
        let outside=false
        for(const piece of imp.path.split('/')){
          if(piece==='..'){if(!parts.length){outside=true;break}parts.pop()}
          else if(piece!=='.'&&piece)parts.push(piece)
        }
        if(outside)continue
        const path=parts.join('/')
        const paths=[path,path+'.js',path+'.mjs',path+'.cjs',path+'/index.js']
        for(const route of paths){
          const dest=byPath.get(route)
          if(!dest)continue
          for(const model of indexedJS(dest)?.functions||[])if(model.exported===imp.member)candidates.push({file:dest,model})
        }
      }
      return candidates.length===1?candidates[0]:null
    }
    if(!/\.kts?$/i.test(file.path))return null
    const pkg=f=>f.text.match(/^\\s*package\\s+([\\w.]+)/m)?.[1]||''
    const candidates=files.filter(f=>/\\.kts?$/i.test(f.path)&&pkg(f)===pkg(file)).flatMap(f=>f.defs.filter(d=>!d.indent&&d.name===name&&!(f===file&&d.start===current.line)).map(d=>({file:f,def:d})))
    if(candidates.length!==1)return null
    const c=candidates[0],model=kotlinFlow(c.file,c.def)
    return model?{file:c.file,model}:null
  }
  let saveTimer,restoring=true
  const pos=saved?.state||data.atlas.saved||{},workspace=project.workspace
  let lastState
  const planner=routePlanner(knowledge,entries,files,data.atlas.deps)
  const recommended=recommendedStart(files,entries,planner.paths,data.atlas.deps)
  const wholeEntry=entries.find(e=>files[e.f].path===recommended)
  const progress=routeProgress(pos.done)
  const previous=new Map(pos.routeCursors||[])
  // Older versions kept a cursor per scope. Only resume an exact source match.
  const legacy=pos.routePath===':project:'?':project:'+(pos.wholeEntry||''):pos.routePath
  let projectCursor=pos.projectCursor||previous.get(legacy)
  const scoped=!!(cover.scope||cover.only||cover.offset)
  function remember(now=false){
    if(!mounted||restoring)return
    clearTimeout(saveTimer)
    const write=()=>{
      if(!mounted||project?.workspace!==workspace)return
      const state={revision:data.atlas.revision,view,layout,scale,dx,dy,width:stage.clientWidth,height:stage.clientHeight,
        source:pane.hidden?'':displayed,line:activeLine,end:activeEnd,closed:[...closed],pages:[...pages],
        done:[...progress],projectCursor,answers:[...answers]}
      lastState=state
      api('map_position',{workspace,bucket:data.atlas.bucket,state}).catch(()=>notice('阅读进度未能保存到本机。'))
    }
    if(now)write()
    else saveTimer=setTimeout(write,350)
  }
  // A search result always opens the exact line, never a separate diagram.
  function locate(p){
    if(!byPath.has(p.file))return
    if(view===6){
      const i=routeSteps.findIndex(s=>s.file===p.file&&s.line===p.line)
      if(i>=0){goStep(i);return}
    }
    if(view===4){
      for(const [key,group] of knowledge.groups){
        const i=group.findIndex(n=>n.file===p.file)
        if(i<0)continue
        if(closed.delete(key)||(pages.get(key)||0)!==Math.floor(i/5)){
          pages.set(key,Math.floor(i/5));paint(4)
        }
        break
      }
      const n=nodes.find(n=>n.file===p.file)
      if(n){highlight(n,true);describeFile(p.file)}
    }
    location={name:p.file,line:p.line,end:p.end}
    preview(p.file,p.line,p.end)
  }
  function describeFile(path){
    const f=byPath.get(path)
    const info=f.ai?'AI 推测 · '+f.ai.explain+' '+f.ai.next:
      [...new Set(f.meta.points.map(v=>v.title))].slice(0,7).join(' · ')||f.path
    details.innerHTML='<strong>'+esc(base(path))+'</strong><p>'+esc(info)+'</p>'
  }
  body.onclick=e=>{
    const row=e.target.closest('.sourceRow')
    if(!row||!displayed||getSelection()?.toString())return
    const line=+row.dataset.line
    if(view===6){
      const i=routeSteps.findIndex(s=>s.file===displayed&&s.line===line)
      if(i>=0)goStep(i)
      else preview(displayed,line)
      return
    }
    locate({file:displayed,line})
  }
  // Keep both source and graph visible as the split pane changes width.
  const featureLayout=()=>stage.clientWidth<510?'stack':stage.clientWidth<880?'right':'both'
  let layout
  function functional(){
    layout=featureLayout()
    const sections=[...knowledge.groups.entries()].sort((a,b)=>b[1].length-a[1].length)
    const root=node(0,0,197,70,projectData.name,sections.length+' 个主题 · '+sections.reduce((n,[,g])=>n+g.length,0)+' 份源码','root','hub',()=>{
      pages.clear()
      if(closed.size)closed.clear()
      else for(const k of knowledge.groups.keys())closed.add(k)
      paint(4)
    })
    const sides=[[],[]],weights=[0,0]
    const limit=5
    for(const [i,[key,group]] of sections.entries()){
      const sign=layout==='both'&&weights[0]<=weights[1]?0:1
      const open=!closed.has(key),page=pages.get(key)||0
      const leaves=open?group.slice(page*limit,page*limit+limit):[]
      const h=Math.max(1,leaves.length+Number(open&&group.length>limit))*78
      sides[sign].push({key,group,leaves,open,page,h,kind:['source','entry','test','config','doc'][i%5]})
      weights[sign]+=h+32
    }
    if(layout==='stack'){
      root.x=204
      root.y=-(weights[1]-32)/2-52
      root.h=54
    }
    for(const [i,parts] of sides.entries()){
      let y=-(weights[i]-32)/2
      const sign=i?1:-1
      for(const {key,group,leaves,open,page,h,kind} of parts){
        const section=node(sign*202,y+h/2,143,48,key+'  '+group.length,'',kind,'topic',()=>{
          if(open)closed.add(key);else closed.delete(key)
          paint(4)
        },{open})
        if(layout==='stack'){
          const y=section.y
          link(root,section,{path:'M110 '+root.y+' H91 Q78 '+root.y+' 78 '+(root.y+13)+' V'+(y-13)+' Q78 '+y+' 91 '+y+' H131'})
        }else link(root,section)
        for(const [j,p] of leaves.entries()){
          const leaf=node(sign*418,y+39+j*78,214,61,p.title,base(p.file),kind,'leaf feature',n=>{
            highlight(n);setFocus(p.file);location={name:p.file,line:p.line,end:p.end};preview(p.file,p.line,p.end)
            describeFile(p.file)
          },{...p,hint:p.file+' · L'+p.line})
          link(section,leaf)
        }
        if(open&&group.length>limit)link(section,node(sign*418,y+h-39,165,38,'下一组  '+(page+1)+' / '+Math.ceil(group.length/limit),'',kind,'more',()=>{
          pages.set(key,(page+1)%Math.ceil(group.length/limit));paint(4)
        }))
        y+=h+32
      }
    }
    detailed=true
    renderCanvas()
    if(!pane.hidden)highlight(nodes.find(n=>n.file===displayed))
    details.innerHTML='<strong>'+(knowledge.multiple?'独立脚本 · 分别阅读':'按功能分组')+'</strong><p>点主题展开或收起，点文件对照源码。</p>'
  }
  function projectPaths(){
    const entry=wholeEntry,file=entry&&files[entry.f],model=entryControl(entry)
    if(!file||!model)return {file,model,pieces:[]}
    const pieces=[],seen=new Set()
    // Each callee has its own control flow. The caller's next operation remains in its own lane.
    function collect(file,model,depth,from){
      const body=[]
      for(const s of model.body){
        const last=body.at(-1)
        if(s.kind==='step'&&last?.kind==='step'){
          last.endLine=s.endLine||s.line
          last.title='连续语句 · L'+last.line+'–'+last.endLine
        }else body.push({...s})
      }
      const name=from?model.name+'()':entry.script?(entry.name==='__main__'?'启动入口':'脚本启动'):'入口 · '+model.name+'()'
      const graph=controlGraph(body,model.line,name,depth?13:21)
      const part={file,model,graph,from,depth,targets:new Map()}
      pieces.push(part)
      seen.add(file.path+':'+model.line+':'+model.name)
      for(const n of graph.nodes){
        const target=n.target&&localTarget(file,n.target,model)
        if(!target)continue
        const key=target.file.path+':'+target.model.line+':'+target.model.name
        part.targets.set(n.id,target)
        if(depth<10&&pieces.length<60&&!seen.has(key))
          collect(target.file,target.model,depth+1,{part,id:n.id})
      }
    }
    collect(file,model,0,null)
    return {file,model,pieces}
  }
  function findItem(){
    modal('定位源码','<input type="search" id="atlasQuery" placeholder="搜索文件、函数、类或功能"><div id="atlasResults"></div>',()=>matches[0]&&locate(matches[0]),'打开首项')
    let matches=[]
    const update=()=>{
      const term=$('atlasQuery').value.trim().toLowerCase()
      matches=knowledge.search.filter(p=>(p.title+' '+p.type+' '+p.file).toLowerCase().includes(term)).slice(0,65)
      $('atlasResults').innerHTML=matches.map((p,i)=>'<button data-result="'+i+'">'+esc(p.type+' · '+p.title)+'<small>'+esc(p.file+' L'+p.line)+'</small></button>').join('')||'<p>没有匹配项</p>'
      for(const b of $('atlasResults').children)b.onclick=()=>{if(b.dataset.result){$('modal').close();locate(matches[+b.dataset.result])}}
    }
    $('atlasQuery').oninput=update;$('atlasQuery').focus();update()
  }
  // The route stays on this canvas while its selected source changes.
  let routeSteps=[],routeIndex=0,compactRoute=false,guide=null
  function openRoute(){
    if(scoped)return coverageActions.whole()
    if(view!==6)paint(6)
    else goStep(routeIndex)
  }
  function projectLessons(pieces){
    const lessons=[],seen=new Set()
    const children=new Map(pieces.filter(p=>p.from).map(p=>[p.from.part.graph.nodes[p.from.id],p]))
    function read(part){
      for(const n of part.graph.nodes){
        if(n.line&&!['join','end','opaque'].includes(n.kind)){
          const f=part.file,key=JSON.stringify([f.path,n.line,f.sha])
          const point=f.meta.points.find(p=>p.line===n.line&&['输入','清洗','输出','处理','存储','模型'].includes(p.type))
          const type=({if:'条件',loop:'循环',return:'返回',origin:'入口',try:'异常'})[n.kind]||
            (children.has(n)?'调用':point?.type|| (n.kind==='call'?'调用':'处理'))
          const title=(n.kind==='step'||n.kind==='call'&&!children.has(n))&&point?point.title:
            n.kind==='step'?'跟踪变量变化':n.title
          const help=({origin:'先看这里接收什么，再顺着调用读。',if:'对照条件成立与不成立时，各自会走哪里。',loop:'看看每一轮做什么，以及何时离开循环。',return:'核对返回给调用方的值。'})[n.kind]||
            (children.has(n)?'在左侧找到调用时传入的参数。下一步看函数在哪里接收它。':
              type==='输出'?'把输出里的变量换成它们的值，预测你会看到什么。':
              type==='输入'?'给这次输入选一个具体的值，记下它存在哪个变量里。':
              '对照左侧代码，找出处理前后的值有什么变化。')
          if(!seen.has(key)){
            lessons.push({key,file:f.path,line:n.line,end:n.endLine,title,help,type})
            seen.add(key)
          }
        }
        if(children.has(n))read(children.get(n))
      }
    }
    if(pieces.length)read(pieces[0])
    return lessons
  }
  let course,visiblePage=''
  const answers=new Map(pos.answers||[])
  const answerKey=s=>s.key+'|'+JSON.stringify([s.quiz?.question,s.quiz?.yes,s.quiz?.no])
  function routeView(){
    if(!course){
      const traced=projectLessons(projectPaths().pieces)
      const hasCalls=traced.some(s=>s.type==='调用'||s.file!==recommended)
      const local=recommended?planner.steps(recommended,false):[]
      const main=local[0]?.example?local:hasCalls?traced:local
      course=readingCourse({main,byPath,groups:knowledge.groups,entries,deps:data.atlas.deps,
        plan:data.atlas.plan,limited:cover.more||cover.scanLimited})
      routeSteps=course.steps
    }
    if(!routeSteps.length){
      node(0,0,218,68,'整个项目','暂无可识别的源码','root','origin',()=>{})
      renderCanvas()
      details.textContent='请点击上方的源码覆盖数量，检查纳入分析的文件。'
      return
    }
    guide=course.guide
    $('routeGoal').hidden=false
    $('routeGoal').textContent=course.goal
    $('routeGoal').title=course.summary
    const current=resumeStep(routeSteps,progress,projectCursor)
    compactRoute=stage.clientWidth<510
    visiblePage=''
    details.innerHTML='<div class="routeLesson" aria-live="polite"><b id="routeTitle"></b><small id="routeHelp"></small></div>'+
      '<div class="routeControls"><label><input type="checkbox" id="routeDone">已读</label><button id="openTeacher">看讲解</button><span class="grow"></span>'+
      '<button class="line" id="routePrev">← 上一步</button><button class="primary" id="routeNext">下一步 →</button></div>'
    $('openTeacher').onclick=()=>{setChat(true);$('chat').scrollTop=0}
    $('routePrev').onclick=()=>goStep(routeIndex-1)
    $('routeNext').onclick=()=>{
      if(routeIndex+1<routeSteps.length){goStep(routeIndex+1);return}
      if($('routeReview')){routeStatus();return}
      const check=document.createElement('div')
      check.id='routeReview'
      const wrong=routeSteps.filter(s=>s.quiz&&answers.get(answerKey(s))==='retry')
      const passed=routeSteps.filter(s=>s.quiz&&answers.get(answerKey(s))==='pass').length
      const questions=routeSteps.filter(s=>s.quiz).length
      if(wrong.length){
        const focus=wrong[0]
        guide={focus,task:focus.quiz.question,answer:focus.quiz.reason}
      }else guide=course.guide
      check.innerHTML='<b>'+(questions?'自测答对 '+passed+' / '+questions+'　':'')+(wrong.length?'回顾易错点 '+wrong.length+' 处':'试着回答')+'</b><p>'+esc(guide.task)+'</p><details><summary>核对思路</summary>'+
        '<p>'+esc(guide.answer)+'</p><button class="line" id="reviewSource">回看 '+esc(base(guide.focus.file))+' 第 '+guide.focus.line+' 行</button></details>'
      details.querySelector('.routeLesson').hidden=true
      details.querySelector('.routeControls label').hidden=true
      details.prepend(check)
      $('reviewSource').onclick=()=>goStep(routeSteps.indexOf(guide.focus))
      $('routeNext').textContent='返回路线'
      $('routePrev').hidden=true
      details.scrollTop=0
    }
    $('routeDone').onchange=e=>{
      const step=routeSteps[routeIndex]
      if(e.target.checked)progress.add(step.key)
      else progress.delete(step.key)
      routeStatus()
      remember(true)
    }
    detailed=true
    goStep(routeSteps.indexOf(current))
  }
  // Show the whole syllabus and expand the current chapter. Only layout is
  // paginated; the course itself is never truncated to fit the canvas.
  function drawCourse(){
    const active=routeSteps[routeIndex].chapter,chapters=course.chapters
    const small=routeSteps.length<=6
    const page=Math.floor((routeIndex-chapters[active].start)/6)
    const key=small?'all':active+'-'+page
    if(visiblePage===key)return
    visiblePage=key
    nodes=[];links=[];labels=[]
    const offset=small?0:Math.min(page*6,Math.max(0,chapters[active].steps.length-6))
    const shown=chapters.map((c,i)=>small?c.steps:i===active?c.steps.slice(offset,offset+6):[])
    const stride=compactRoute?64:72
    const heights=shown.map(list=>Math.max(1,list.length)*stride)
    const total=heights.reduce((a,b)=>a+b,0)
    const hx=compactRoute?0:-198
    const root=node(hx,compactRoute?-total/2-34:0,compactRoute?140:128,compactRoute?46:68,'整个项目','已读 0 / '+routeSteps.length,'root','origin routeHub',()=>goStep(routeIndex))
    let y=-total/2
    for(const [i,c] of chapters.entries()){
      const leaves=shown[i],mid=y+heights[i]/2
      const topic=node(compactRoute?-104:-26,mid,compactRoute?137:150,52,c.title,'第 '+(i+1)+' 章','entry','chapterNode',()=>{
        const target=resumeStep(c.steps,progress,null)
        goStep(c.start+c.steps.indexOf(target))
      },{chapter:i,hint:c.goal})
      link(root,topic,compactRoute?{path:'M-66 '+root.y+' H-190 V'+mid+' H-172'}:{})
      for(const [j,s] of leaves.entries()){
        const step=c.start+offset+j
        const kind=['输入','入口','接口','事件'].includes(s.type)?'source':
          ['输出','返回','测试验证'].includes(s.type)?'entry':['条件','循环','异常'].includes(s.type)?'config':'test'
        const sub=base(s.file)+' · L'+s.line
        const leaf=node(compactRoute?81:178,y+(j+.5)*stride,compactRoute?186:200,compactRoute?54:60,s.title,sub,kind,'routeStep',
          ()=>goStep(step),{file:s.file,line:s.line,step,hint:s.title+' · '+s.file+' L'+s.line})
        link(topic,leaf)
      }
      y+=heights[i]
    }
    renderCanvas()
  }
  function teach(step){
    const c=course.chapters[step.chapter],coach=$('mapCoach')
    const q=step.quiz,id=answerKey(step),answered=answers.get(id)
    const top=routeIndex===0
    const lead=top?course.summary:''
    const caption=top?'从一个任务开始':'第 '+(step.chapter+1)+' 章 · '+c.title
    const extra=top&&course.limited?' 当前仅覆盖已索引的部分。':''
    const scope=top&&data.atlas.plan?.files?'Codex 阅读了 '+data.atlas.plan.files+' 份源码片段 · 本批索引 '+cover.included+' 份源码':''
    const order=q&&((step.line+step.file.length)%2===0?[q.yes,q.no]:[q.no,q.yes])
    const branches=(step.branch||[]).map(a=>'<button class="branchJump" data-jump="'+a.line+'">'+'查看'+a.label+'分支</button>').join('')
    coach.innerHTML='<h3>'+esc(caption)+'</h3>'+(lead?'<p>'+esc(lead+extra)+'</p>':'')+(scope?'<small id="routeCoverage">'+esc(scope)+'</small>':'')+
      '<div class="teachNote"><b>为什么读这里</b><p>'+esc(step.why)+'</p>'+branches+'</div>'+
      (q?'<div id="stepQuiz"><b>试一试</b><p>'+esc(q.question)+'</p><div class="quizOptions">'+
        order.map((v,i)=>'<button class="line" data-choice="'+i+'">'+esc(v)+'</button>').join('')+
        '</div><div id="quizFeedback" aria-live="polite"></div></div>':'')+
      '<p id="mapStepTip">'+esc(step.transition)+'</p>'
    for(const b of coach.querySelectorAll('[data-jump]'))b.onclick=()=>{
      const line=+b.dataset.jump
      location={name:step.file,line};preview(step.file,line)
    }
    const feedback=state=>{
      const area=$('quizFeedback')
      area.className=state==='pass'?'pass':'retry'
      area.textContent=state==='pass'?'答对了。'+q.reason:'再想一下。'+q.hint
      if(state==='retry'){
        const back=document.createElement('button')
        back.className='branchJump';back.textContent='回看第 '+step.line+' 行'
        back.onclick=()=>preview(step.file,step.line,step.end)
        area.append(back)
      }
      for(const b of coach.querySelectorAll('[data-choice]')){
        b.classList.toggle('correct',state==='pass'&&order[b.dataset.choice]===q.yes)
        b.classList.toggle('incorrect',state==='retry'&&order[b.dataset.choice]!==q.yes)
        b.disabled=state==='pass'
      }
    }
    if(q&&answered)feedback(answered)
    for(const b of coach.querySelectorAll('[data-choice]'))b.onclick=()=>{
      const state=order[b.dataset.choice]===q.yes?'pass':'retry'
      answers.set(id,state);feedback(state);remember(true)
      $('quizFeedback').scrollIntoView({block:'nearest'})
    }
    if($('chat').firstElementChild===coach)$('chat').scrollTop=0
  }
  function routeStatus(){
    const step=routeSteps[routeIndex]
    const count=routeSteps.length,done=routeSteps.filter(s=>progress.has(s.key)).length
    const hub=world.querySelector('.routeHub')
    hub.querySelector('small').textContent=done===count?'全部读完 ✓':'已读 '+done+' / '+count
    for(const b of world.querySelectorAll('[data-chapter]')){
      const i=+b.dataset.chapter,c=course.chapters[i]
      const n=c.steps.filter(s=>progress.has(s.key)).length
      b.classList.toggle('activeChapter',step.chapter===i)
      b.querySelector('small').textContent='第 '+(i+1)+' 章 · '+n+' / '+c.steps.length
    }
    hub.title='定位当前步骤 · 已读 '+done+' / '+count
    for(const b of world.querySelectorAll('[data-step]')){
      const i=+b.dataset.step,learned=progress.has(routeSteps[i].key)
      b.classList.toggle('learned',learned)
      b.setAttribute('aria-current',i===routeIndex?'step':'false')
      b.setAttribute('aria-label','第 '+(i+1)+' 步 '+routeSteps[i].title+(learned?' 已读':''))
    }
    $('routeReview')?.remove()
    details.querySelector('.routeLesson').hidden=false
    details.querySelector('.routeControls label').hidden=false
    $('routeDone').checked=progress.has(step.key)
    const range=step.line+(step.end>step.line?'–'+step.end:'')
    $('routeTitle').textContent=(routeIndex+1)+' / '+count+'　'+step.title+' · '+base(step.file)+' 第 '+range+' 行'
    $('routeHelp').textContent=step.explain||step.help
    $('routeGoal').textContent=course.chapters[step.chapter].goal
    teach(step)
    const next=routeSteps[routeIndex+1]
    $('routeNext').textContent=next?'下一步 →':'检查理解 →'
    $('routeNext').title=next?'接下来读「'+next.title+'」':'试着回答一个问题'
    if(next&&next.chapter!==step.chapter)$('routeNext').textContent='下一章 →'
    details.scrollTop=0
    $('routePrev').disabled=routeIndex===0
    $('routePrev').hidden=count===1
  }
  function goStep(i){
    const step=routeSteps[i]
    if(view!==6||!step)return
    routeIndex=i
    projectCursor=step.key
    setFocus(step.file)
    location={name:step.file,line:step.line,end:step.end}
    preview(step.file,step.line,step.end)
    drawCourse()
    highlight(nodes.find(n=>n.step===i),true)
    routeStatus()
    remember(true)
  }
  $('features').onclick=()=>paint(4)
  $('atlasSearch').onclick=findItem
  $('atlasRoute').onclick=openRoute

  function paint(next){
    // Only two modes. Keep the directory as the architecture fallback when
    // there are no indexed source files, including partially readable projects.
    view=next===6?6:knowledge.groups.size?4:0
    const learning=view===6
    $('routeGoal').hidden=true
    $('mapCoach').innerHTML='<h3></h3><p></p><p id="mapStepTip"></p>'
    $('features').setAttribute('aria-pressed',String(!learning))
    $('atlasRoute').setAttribute('aria-pressed',String(learning))
    $('mapName').innerHTML=mark('root')+'<b>'+esc(projectData.name)+'</b>'
    $('mapInfo').hidden=learning
    $('mapInfo').textContent=view===4?knowledge.groups.size+' 个主题':projectData.count+' 个文件'
    box.classList.toggle('readingRoute',learning)
    const coach=$('mapCoach')
    coach.querySelector('h3').textContent=learning?'这次怎么学':'了解项目分工'
    coach.querySelector('p').textContent=learning?'当前项目还没有可用的学习步骤。':'先看项目有哪些功能，再点文件查看源码。'
    $('mapStepTip').textContent=learning?'':'点「学习路线」跟着例子读代码。'
    detailed=false
    nodes=[];links=[];labels=[]
    if(learning)routeView()
    else if(view===4)functional()
    else structure()
    suggestMapQuestion()
    refreshHint()
  }
  $('zoomOut').onclick=()=>zoom(scale/1.22)
  $('zoomIn').onclick=()=>zoom(scale*1.22)
  $('zoomLabel').onclick=()=>zoom(1)
  $('fitMap').onclick=()=>fit(true)
  $('mapPanel').onclick=()=>{
    const visible=!$('desk').classList.toggle('mapSpace')
    $('mapPanel').title=visible?'收起文件栏':'显示文件栏'
    $('mapPanel').setAttribute('aria-label',$('mapPanel').title)
    $('mapPanel').setAttribute('aria-pressed',String(visible))
  }
  $('wideMap').onclick=()=>{
    wide=!wide
    pair.classList.toggle('wideMap',wide)
    $('wideMap').title=wide?'退出大图 (Esc)':'展开画布'
    $('wideMap').setAttribute('aria-label',$('wideMap').title)
    $('wideMap').setAttribute('aria-pressed',String(wide));fit()
  }
  stage.onpointerdown=e=>{
    if(e.button||e.target.closest('button,.mapZoom'))return
    drag={x:e.clientX-dx,y:e.clientY-dy}
    stage.setPointerCapture(e.pointerId);stage.classList.add('dragging')
  }
  stage.onpointermove=e=>{if(drag){dx=e.clientX-drag.x;dy=e.clientY-drag.y;transform()}}
  stage.onlostpointercapture=()=>{drag=null;stage.classList.remove('dragging')}
  stage.addEventListener('wheel',e=>{
    e.preventDefault()
    if(scrollable&&!e.ctrlKey&&!e.metaKey){
      const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
      if(scale*(bounds.bottom-bounds.top)>stage.clientHeight-60)
        dy=clamp(dy-e.deltaY,stage.clientHeight-50-scale*bounds.bottom,18-scale*bounds.top)
      if(scale*(bounds.right-bounds.left)>stage.clientWidth-15)
        dx=clamp(dx-e.deltaX,stage.clientWidth-20-scale*bounds.right,20-scale*bounds.left)
      transform();return
    }
    const rect=stage.getBoundingClientRect()
    zoom(scale*Math.exp(-e.deltaY*(e.ctrlKey ? .016 : .002)),e.clientX-rect.left,e.clientY-rect.top)
  },{passive:false})
  pair.onkeydown=e=>{
    if(view!==6||!routeSteps.length||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.target.closest('select,input,#mapGrip,#mapLines'))return
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();goStep(routeIndex+(e.key==='ArrowRight'?1:-1))
    }
  }
  stage.onkeydown=e=>{
    if(e.key==='0')fit(true)
    if(e.key==='+'||e.key==='=')zoom(scale*1.2)
    if(e.key==='-')zoom(scale/1.2)
  }
  const escape=e=>{if(wide&&e.key==='Escape'&&!document.querySelector('dialog[open]'))$('wideMap').click()}
  document.addEventListener('keydown',escape)
  const observer=new ResizeObserver(()=>{
    if(!mounted)return
    if(view===4&&layout!==featureLayout()){
      paint(4)
      return
    }
    if(view===6&&routeSteps.length&&compactRoute!==(stage.clientWidth<510)){
      const review=$('routeReview')?.querySelector('details')
      paint(6)
      if(review&&$('routeNext')){
        $('routeNext').click()
        $('routeReview').querySelector('details').open=review.open
      }
      return
    }
    fit()
    if(view===6&&routeSteps.length)highlight(nodes.find(n=>n.step===routeIndex),true)
  })
  observer.observe(stage)
  disposeMap=()=>{
    clearTimeout(saveTimer);remember(true);mounted=false;previewMapFile=null;$('desk').classList.remove('readingPair')
    mapBookmark={project,signature,state:lastState}
    $('desk').classList.remove('mapSpace');observer.disconnect();document.removeEventListener('keydown',escape);disposeMap=null}
  if(knowledge.groups.size>6&&pos.revision!==data.atlas.revision){
    for(const k of knowledge.groups.keys())closed.add(k)
  }
  const same=pos.revision===data.atlas.revision
  // Map the former runtime views to architecture and retain the source pane.
  const resumeRoute=recommended&&(same?pos.view===6:coverageActions.opening)
  const first=!scoped&&(coverageActions.forceRoute||resumeRoute)?6:4
  if(same){
    for(const k of pos.closed||[])closed.add(k)
    for(const [k,v] of pos.pages||[])pages.set(k,v)
    if(first===4&&pos.source&&byPath.has(pos.source)){
      location={name:pos.source,line:pos.line,end:pos.end}
      preview(pos.source,pos.line,pos.end)
    }
  }
  paint(first)
  restoring=false
  remember(true)
  if(same&&view===pos.view&&view!==6&&pos.layout===layout){
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(mounted&&view===pos.view&&pos.width===stage.clientWidth&&pos.height===stage.clientHeight){
        scale=pos.scale;dx=pos.dx;dy=pos.dy;transform()
      }
    }))
  }
}
