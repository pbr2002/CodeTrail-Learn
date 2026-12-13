// Offline project maps. Only numeric geometry and palette constants enter the SVG.
// Names and code are always rendered as text.
let disposeMap=null,runBookmark=null,previewMapFile=null
function drawGraph(data,projectData){
  const {files,symbols}=buildIndex(data.files)
  const byPath=new Map(files.map(f=>[f.path,f]))
  const ordered=[...symbols].sort((a,b)=>a.name.localeCompare(b.name))
  const label=d=>d.name+' · '+base(files[d.f].path)+' L'+d.start
  const preferred=symbols.find(d=>d.name==='main'&&d.calls.length)||
    symbols.find(d=>files[d.f].path===file?.name&&d.calls.length)||
    symbols.find(d=>d.calls.length)||symbols[0]
  const palette={source:'#3164c4',entry:'#097761',test:'#8960ba',config:'#ad6216',doc:'#087d78',other:'#636976',root:'#202532',warn:'#b6433e'}
  const classIcons={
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
  const mark=k=>'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+classIcons[k]+'"/></svg>'
  const entries=runEntries(files,symbols)
  const box=$('graph')
  const control=(id,title,content)=>'<button id="'+id+'" aria-label="'+title+'" title="'+title+'">'+content+'</button>'
  $('desk').classList.add('mapSpace')
  box.innerHTML='<div class="mapBar">'+control('mapPanel','显示文件栏',mark('panel'))+'<div class="mapViews"  aria-label="导图视图">'+
    [[0,'项目结构'],[2,'逻辑流程'],[1,'函数调用']].map(([i,t])=>'<button data-view="'+i+'" '+(i===1&&!symbols.length?'disabled':'')+'>'+t+'</button>').join('')+
    '</div><span class="grow"></span>'+control('mapChat','收起 Codex','收起 Codex')+control('compareCode','对照源码',mark('source'))+control('reloadMap','重新扫描',icon('refresh'))+control('wideMap','展开画布',mark('expand'))+'</div>'+
    '<div class="mapSub"><div id="mapName"></div><span id="entryName" hidden></span><select id="runEntry" aria-label="切换程序入口" hidden></select><select id="symbolSelect" aria-label="选择要读的函数">'+ordered.map(d=>'<option value="'+d.id+'">'+esc(label(d))+'</option>').join('')+'</select>'+control('functionDetail','查看函数内部','看函数内部')+'<small id="mapInfo"></small></div>'+
    '<div class="logicBar" id="logicBar" hidden><div class="logicTabs" aria-label="阅读方式">'+control('branchOverview','查看分支总览','分支总览')+control('branchReplay','查看运行回放','运行回放')+'</div>'+control('backControlEntry','返回入口图','返回入口图')+'<select id="replayCase" aria-label="选择测试用例" hidden><option value="1">1 · 超时，切换成功</option><option value="2">2 · A 直接成功</option><option value="3">3 · 429，切换成功</option><option value="4">4 · 候选用尽</option><option value="5">5 · 401，立即停止</option><option value="0">完整测试记录 · 五轮</option></select></div>'+
    '<div id="mapStage" tabindex="0" aria-label="图形画布，可拖动，用加减键缩放，按 0 适应窗口"><div id="mapWorld"></div><div id="mapEmpty" hidden></div>'+
    '<div class="mapZoom">'+control('zoomOut','缩小','−')+control('zoomLabel','恢复原始大小','100%')+control('zoomIn','放大','+')+control('fitMap','适应窗口',mark('fit'))+'</div></div>'+
    '<div id="mapDetails"></div><div id="trace" hidden></div>'
  const stage=$('mapStage'),world=$('mapWorld'),details=$('mapDetails')
  let view=0,focus=preferred,selected=null,trace=[],wide=false
  let scale=1,dx=0,dy=0,nodes=[],links=[],labels=[],bounds,drag=null
  // Reading is independent of the workbench editor. Keep the graph and its
  // reading position mounted while the left hand pane follows each step.
  const pair=$('mapPair'),pane=$('mapSource'),grip=$('mapGrip'),body=$('mapLines')
  let mounted=true,request=0,displayed='',activeLine=1,location=null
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
    pane.hidden=grip.hidden=true
    $('compareCode').setAttribute('aria-pressed','false')
  }
  async function preview(name,line=1){
    if(!name||!mounted)return
    const token=++request
    pane.hidden=grip.hidden=false
    $('compareCode').setAttribute('aria-pressed','true')
    $('sourceName').textContent=name
    $('sourceName').title=name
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
    activeLine=line
    $('sourceEdit').disabled=false
    $('sourcePos').textContent='L'+line+' · 已保存版本'
    body.querySelector('.currentLine')?.classList.remove('currentLine')
    const row=body.children[line-1]
    if(!row)return
    row.classList.add('currentLine')
    const y=row.offsetTop-body.scrollTop
    if(y<28||y+row.offsetHeight>body.clientHeight-28)body.scrollTop=row.offsetTop-body.clientHeight*.36
  }
  function follow(name,line){
    location={name,line}
    if(!pane.hidden)preview(name,line)
  }
  function compare(){
    if(location?.name)preview(location.name,location.line)
    else if(files.length)preview(files[0].path)
  }
  $('compareCode').onclick=()=>pane.hidden?compare():closeSource()
  $('sourceClose').onclick=closeSource
  $('sourceEdit').onclick=()=>{if(displayed)positionAt(displayed,activeLine)}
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
  function setFocus(name){mapFocus=name||'';updateContext()}
  function transform(){
    world.style.transform='translate('+dx+'px,'+dy+'px) scale('+scale+')'
    $('zoomLabel').textContent=Math.round(100*scale)+'%'
  }
  function fit(){
    if(!stage.clientWidth||!bounds)return
    const {left,right,top,bottom}=bounds
    scale=Math.max(.12,Math.min(1.22,(stage.clientWidth-42)/(right-left),(stage.clientHeight-(view===3?60:82))/(bottom-top)))
    dx=stage.clientWidth/2-(left+right)*scale/2
    dy=(stage.clientHeight-(view===3?28:40))/2-(top+bottom)*scale/2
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
        (n.open!==undefined?' aria-expanded="'+n.open+'"':'')+'>'+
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
      if(x<scale*n.w/2||x>stage.clientWidth-scale*n.w/2||y<scale*n.h/2||y>stage.clientHeight-scale*n.h/2-(view===3?17:40)){
        dx=stage.clientWidth/2-scale*n.x;dy=(stage.clientHeight-(view===3?28:40))/2-scale*n.y;transform()
      }
    }
  }
  function fileDetails(n){
    selected=n?.file||null;setFocus(selected);highlight(n)
    if(selected)follow(selected,1)
    const defs=byPath.get(selected)?.defs||[]
    details.innerHTML=n?'<div class="row"><strong>'+esc(selected)+'</strong></div>'+
      '<div class="mapFuncs">'+defs.map(d=>'<button data-fn="'+d.id+'">'+esc(d.name)+'()</button>').join('')+'</div>':
      '<b>'+esc(projectData.name)+'</b><p>点分支折叠或展开，点文件在左侧查看源码和函数。</p>'
    for(const b of details.querySelectorAll('[data-fn]'))b.onclick=()=>{focus=symbols[+b.dataset.fn];paint(1)}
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
  function calls(){
    // Expand unique calls in source order, with a finite budget for recursive/large graphs.
    const fnNode=(d,x,y,kind,extra='')=>node(x,y,188,56,d.name,base(files[d.f].path)+' · L'+d.start,kind,'fn '+extra,()=>{
      if(d===focus)preview(files[d.f].path,d.start)
      else {focus=d;paint(1)}
    },{symbol:d.id,file:files[d.f].path,line:d.start,hint:label(d)})
    const parents=[...new Set(focus.incoming.map(c=>c.id))].slice(0,4)
    let lane=0
    function visit(d,depth,ancestors){
      const current=fnNode(d,0,depth*111,depth===0?'root':depth===1?'source':'doc',depth===0?'origin':'')
      const children=[]
      if(depth<3&&!ancestors.includes(d.id)){
        const seen=new Set()
        for(const c of d.calls){
          if(seen.size>=5||nodes.length>=18)break
          if(seen.has(c.name))continue
          seen.add(c.name)
          for(const id of c.targets.slice(0,2)){
            const child=visit(symbols[id],depth+1,ancestors.concat(d.id))
            children.push(child)
            link(current,child,{vertical:true,arrow:true,dash:c.targets.length!==1})
          }
        }
      }
      current.x=children.length?(children[0].x+children.at(-1).x)/2:lane++*210
      return current
    }
    const center=visit(focus,0,[])
    parents.forEach((id,i)=>{
      const parent=fnNode(symbols[id],center.x+(i-(parents.length-1)/2)*210,-111,'test')
      link(parent,center,{arrow:true,vertical:true,kind:'test'})
    })
    renderCanvas()
  }
  function flow(){
    const source=files[focus.f],lines=source.lines
    const block=(x,y,title,subtitle,kind,line,style='process')=>
      node(x,y,style==='decision'?246:212,style==='decision'?86:52,title,subtitle,kind,style,
        n=>moveTo(n.traceIndex),{file:source.path,line,hint:lines[line-1]?.trim()})
    function connect(a,b,text='',kind=b.kind,side=false,path=''){
      link(a,b,{arrow:true,vertical:!side,kind,path})
      if(text)labels.push({title:text,kind,w:46,h:22,x:side?(a.x+a.w/2+b.x-b.w/2)/2:a.x,y:side?a.y:(a.y+a.h/2+b.y-b.h/2)/2})
    }
    const start=block(0,0,focus.name,base(source.path)+' · L'+focus.start,'root',focus.start,'origin')
    const find=re=>lines.findIndex((s,i)=>i+1>=focus.start&&i+1<=focus.end&&re.test(s))+1
    const models=find(/=\s*\w+\.modelsFor\(/),send=find(/return\s+\w+\.send\(/)
    const caught=find(/catch\s*\(/),retry=find(/if\s*\(\s*!canSwitch\s*\|\|.*lastIndex/),stop=find(/throw\s+e\b/)
    if(models&&send&&caught&&retry&&stop&&models<send&&send<caught&&caught<retry&&retry<stop){
      const choose=block(0,91,'选择候选模型',lines[models-1].trim().split('=').pop().trim(),'source',models)
      const request=block(0,184,'请求当前模型',lines[send-1].trim().replace(/^return\s+/,''),'source',send)
      const success=block(0,300,'请求成功？','', 'config',caught,'decision')
      const answer=block(340,300,'返回请求结果','调用结束','entry',send)
      const switchable=block(0,444,'允许切换且还有候选？','','config',retry,'decision')
      const fail=block(340,444,'抛出异常',lines[stop-1].trim(),'warn',stop)
      const next=block(0,560,'尝试下一个模型','继续循环','source',find(/for\s*\(/)||models)
      connect(start,choose);connect(choose,request);connect(request,success)
      connect(success,answer,'是','entry',true);connect(success,switchable,'否','warn')
      connect(switchable,fail,'否','warn',true);connect(switchable,next,'是','entry')
      connect(next,request,'','source',false,'M-106 560H-172Q-188 560 -188 544V200Q-188 184 -172 184H-108')
      labels.push({title:'重试',kind:'source',x:-188,y:368,w:46,h:22})
    }else{
      let previous=start,prevLabel='',y=0,count=0
      const indexByLine=new Map()
      for(const [i,v] of trace.entries())if(v.path.length===1&&!indexByLine.has(v.line))indexByLine.set(v.line,i)
      for(const [line,index] of indexByLine){
        if(line===focus.start||count>=8)continue
        const code=lines[line-1].trim(),guard=code.match(/^require\s*\((.*)\)\s*(?:\{|$)/)
        const isReturn=/^return\b/.test(code)
        const condition=code.match(/^(?:if|while)\s*\(?(.+?)\)?\s*(?:\{|:|$)/)
        const branch=!!guard||!!condition
        y+=branch?128:106
        const title=guard?guard[1]+' ?':condition?condition[1]+' ?':isReturn?'返回计算结果':trace[index].title
        const n=block(0,y,title,branch?'':code.replace(/^return\s+/,''),branch?'config':isReturn?'entry':'source',line,branch?'decision':'process')
        connect(previous,n,prevLabel,prevLabel?'entry':n.kind)
        prevLabel=''
        if(guard){
          const msg=code.match(/\{\s*"([^"]+)"/)?.[1]||'IllegalArgumentException'
          const err=block(340,y,'参数检查失败',msg,'warn',line)
          connect(n,err,'否','warn',true);prevLabel='是'
        }else if(condition){
          const trueBody=lines[line]?.trim()
          const action=block(340,y,'进入分支',trueBody||code,'source',trueBody?line+1:line,'process')
          connect(n,action,'是','source',true)
          // Unparsed branches are shown as reading landmarks, never as verified control flow.
        }
        previous=n;count++
        if(isReturn)break
      }
      if(count===0||prevLabel){
        const end=block(0,y+115,'函数末尾',base(source.path)+' · L'+focus.end,'entry',focus.end)
        connect(previous,end,prevLabel,'entry')
      }
    }
    // Walk the diagram's own landmarks, including exceptional paths.
    trace=nodes.map((n,i)=>{
      n.traceIndex=i
      return {file:source.path,line:n.line,code:lines[n.line-1]||'',title:n.title,
        tip:n.style==='decision'?'先选一个输入，沿着「是」或「否」的箭头看下一步。':'点击下方行号查看源码。图中包含不同分支，跟读顺序不代表实际执行顺序。'}
    })
    renderCanvas()
  }
  function moveTo(i){
    const v=trace[i]
    setFocus(v.file);follow(v.file,v.line)
    const traceView=$('trace')
    traceView.innerHTML='<div class="row"><b id="traceTitle">'+esc(v.title)+'</b><small>'+ (i+1)+' / '+trace.length+'</small><span class="grow"></span><button id="traceBack" '+(i?'':'disabled')+'>上一步</button><button class="line" id="traceNext" '+(trace.length===1?'disabled':'')+'>'+(i===trace.length-1?'从头读':'下一步 →')+'</button></div>'+
      '<pre id="traceCode">'+esc(v.code.trim())+'</pre><div class="row"><button id="traceJump">'+esc(v.file)+' · L'+v.line+' ←</button><span class="grow"></span><small>静态跟读</small></div>'
    $('traceJump').onclick=()=>preview(v.file,v.line)
    $('traceBack').onclick=()=>moveTo(i-1)
    $('traceNext').onclick=()=>moveTo((i+1)%trace.length)
    let n=nodes.find(x=>x.traceIndex===i)
    if(view===1)n=nodes.find(x=>x.file===v.file&&symbols[x.symbol]?.name===v.path.at(-1))
    if(view===2&&!n)n=nodes.find(x=>x.file===v.file&&x.line===v.line)
    highlight(n,i!==0)
    const tip=$('mapStepTip')
    if(tip)tip.textContent=v.tip
  }
  // The whole invocation stays on the canvas when the current file changes.
  const signature=JSON.stringify(files.map(f=>[f.path,f.sha]).sort(([a],[b])=>a.localeCompare(b)))
  const saved=runBookmark?.project===project&&runBookmark.signature===signature?runBookmark:null
  let runStart=entries.find(d=>d.key===saved?.key)||entries[0],journey=null,cursor=saved?.cursor||0
  let reading=saved?.reading||'overview',round=saved?.round??1
  let recording=runStart?recordedJourney(runStart,files,DEMO_RECORDING):null
  const caseMenu=$('replayCase')
  caseMenu.value=String(round)
  function switchReading(next){
    if(reading===next)return
    reading=next;paint(3)
  }
  $('branchOverview').onclick=()=>switchReading('overview')
  $('branchReplay').onclick=()=>switchReading('replay')
  caseMenu.onchange=()=>{round=+caseMenu.value;cursor=0;paint(3)}
  const entryMenu=$('runEntry')
  const entryLabel=d=>'程序入口 · '+d.name+(d.script?'':'()')+' · '+files[d.f].path+' L'+d.start
  if(entries.length===1){
    $('entryName').textContent=entryLabel(runStart)
    $('entryName').title=entryLabel(runStart)
  }else if(entries.length>1){
    entryMenu.innerHTML=entries.map((d,i)=>'<option value="'+i+'">'+esc(entryLabel(d))+'</option>').join('')
  }
  entryMenu.value=String(entries.indexOf(runStart))
  entryMenu.onchange=()=>{
    drill=null;cursor=0;runStart=entries[+entryMenu.value];recording=recordedJourney(runStart,files,DEMO_RECORDING)
    paint(3);if(reading==='replay')selectStepFunction()
  }

  function demoGraph(take){
    const route='RouteTest.kt',router='Router.kt'
    const refs={
      start:[route,17],setup:[route,2],choose:[router,5],request:[router,8],
      status:['FakeServer.kt',15],eligibility:[router,10],candidate:[router,11],
      retry:[router,6],answer:[router,8],stop:[router,12],caught:[route,10],
      verify:[route,12],end:[route,23]
    }
    const add=(key,x,y,title,sub,kind,style='branchNode')=>{
      const [file,line]=refs[key]
      return node(x,y,style==='decision'?202:172,style==='decision'?71:48,title,sub,kind,style,n=>take(key,n),{file,line,branchKey:key})
    }
    const start=add('start',0,0,'测试入口 · main()','依次运行五个测试用例','root','origin')
    const setup=add('setup',0,65,'准备当前用例','构造配置与模拟响应','test')
    const choose=add('choose',0,130,'读取候选模型','Config → [A, B]','source')
    const request=add('request',0,195,'请求当前模型','先请求 A','source')
    const status=add('status',0,275,'请求成功？','','config','decision')
    const answer=add('answer',276,275,'返回 OK','交还给 runCase','entry')
    const eligibility=add('eligibility',0,375,'错误允许切换？','','config','decision')
    const candidate=add('candidate',0,475,'还有候选模型？','','config','decision')
    const retry=add('retry',-276,475,'尝试下一个','B 是本例最后一个候选','source')
    const stop=add('stop',276,475,'抛出 Failure','不再请求模型','warn')
    const caught=add('caught',276,551,'转成 STOP + 错误码','runCase 接住异常','warn')
    const verify=add('verify',0,631,'校验并打印结果','回到 main，继续下一轮','test')
    const end=add('end',0,704,'五轮结束','测试程序退出','root','origin')
    const edge=(a,b,{text='',x=0,y=0,path='',horizontal=false,kind=b.kind}={})=>{
      link(a,b,{arrow:true,vertical:!horizontal,path,kind})
      if(text)labels.push({title:text,x,y,w:text.length*14+12,h:22,kind})
    }
    edge(start,setup);edge(setup,choose);edge(choose,request);edge(request,status)
    edge(status,answer,{text:'是',x:157,y:275,horizontal:true})
    edge(status,eligibility,{text:'失败',x:0,y:325,kind:'warn'})
    edge(eligibility,candidate,{text:'超时 / 429 / 503',x:0,y:425,kind:'source'})
    edge(eligibility,stop,{text:'否，如 401',x:276,y:375,kind:'warn',path:'M102 375 H264 Q276 375 276 387 V449'})
    edge(candidate,retry,{text:'是',x:-157,y:475,horizontal:true})
    edge(candidate,stop,{text:'否',x:157,y:475,horizontal:true})
    edge(retry,request,{text:'重试',x:-276,y:399,path:'M-276 451 V195 H-88'})
    edge(stop,caught);edge(caught,verify)
    edge(answer,verify,{path:'M362 275 H411 V631 H88'})
    edge(verify,end,{text:'五轮都完成后',x:0,y:667})
    edge(verify,setup,{text:'下一轮',x:425,y:125,kind:'test',path:'M86 643 Q105 653 121 653 H429 Q451 653 451 631 V86 Q451 65 430 65 H88'})
    labels.push({title:'',x:452,y:480,w:2,h:2,kind:'source'})
    renderCanvas()
  }
  function nodeDetail(n,tip){
    highlight(n,true)
    setFocus(n.file);follow(n.file,n.line)
    const d=byPath.get(n.file)?.defs.filter(d=>d.start<=n.line&&d.end>=n.line).at(-1)
    if(d)focus=d
    const code=byPath.get(n.file)?.lines[n.line-1]||''
    $('trace').innerHTML='<div class="row runTop"><b id="traceTitle">'+esc(n.title)+'</b><button id="traceJump">'+esc(n.file+' · L'+n.line+' ←')+'</button></div><div id="runTip">'+esc(tip)+'</div><pre id="traceCode">'+esc(code.trim())+'</pre>'
    $('traceJump').onclick=()=>preview(n.file,n.line)
  }
  $('backControlEntry').onclick=()=>{drill=null;paint(3)}
  let drill=null
  function entryControl(){
    if(!runStart)return null
    const file=files[runStart.f]
    if(file.flow){
      if(runStart.script)return {name:runStart.name,line:runStart.start,body:file.flow.script}
      return file.flow.functions.find(f=>f.line===runStart.start&&f.name===runStart.name)||null
    }
    return /\.kts?$/i.test(file.path)&&!runStart.script?kotlinFlow(file,runStart):null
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
    const pkg=f=>f.text.match(/^\\s*package\\s+([\\w.]+)/m)?.[1]||''
    const candidates=files.filter(f=>/\\.kts?$/i.test(f.path)&&pkg(f)===pkg(file)).flatMap(f=>f.defs.filter(d=>!d.indent&&d.name===name&&!(f===file&&d.start===current.line)).map(d=>({file:f,def:d})))
    if(candidates.length!==1)return null
    const c=candidates[0],model=kotlinFlow(c.file,c.def)
    return model?{file:c.file,model}:null
  }
  function renderControl(model){
    const file=drill?.file||files[runStart.f]
    const current=drill?.model||model
    const graph=controlGraph(current.body,current.line,drill?'函数 · '+current.name:'程序入口 · '+current.name)
    const message='根据已保存的源码画出分支，未运行此项目。箭头按源码结构标示分支，不判断这次会走哪边。'+
      (graph.partial?' 图中标出的复杂路径或超出上限的内容未展开。':' 异常和动态调用只有能静态区分时才显示。')
    const tip=$('mapStepTip')
    if(tip)tip.textContent=message
    $('mapInfo').textContent=graph.partial?'静态分支 · 部分未展开':'静态分支 · 未执行'
    $('mapInfo').title=message
    const colors={origin:'root',end:'root',if:'config',loop:'config',call:'source',return:'entry',raise:'warn',opaque:'warn',break:'config',continue:'config',join:'other',step:'other'}
    const elems=graph.nodes.map(s=>{
      const isDecision=s.kind==='if'||s.kind==='loop'
      const code=file.lines[s.line-1]?.trim()
      const loc=base(file.path)+' · L'+s.line
      const open=(n)=>{
        const explanation=s.kind==='opaque'?'这段源码不在已支持的结构内。程序可能继续、跳转或退出，图不猜测。':
          isDecision?'检查条件，再沿「是／否」或「进入／不进入」阅读。':'这是源码中的位置，不是实测运行。'
        nodeDetail(n,explanation)
        const target=s.target?localTarget(file,s.target,current):null
        if(target){
          $('traceJump').insertAdjacentHTML('afterend',control('openControlFunction','查看候选函数的分支图','查看 '+esc(target.model.name)+'() 的分支'))
          $('openControlFunction').onclick=()=>{drill=target;paint(3)}
        }
      }
      return node(s.lane*248,s.level*105,isDecision?223:213,isDecision?70:52,s.title,isDecision?'':loc,
        colors[s.kind]||'other',isDecision?'decision':s.kind==='origin'||s.kind==='end'?'origin':'branchNode',
        open,{file:file.path,line:s.line,hint:(code||s.title)+' · '+loc,staticType:s.kind})
    })
    for(const [i,e] of graph.edges.entries()){
      const a=elems[e.from],b=elems[e.to]
      let path='',x=(a.x+b.x)/2,y=a.y+(b.y-a.y)/2
      if(e.route){
        const back=e.route==='back'
        const vertical=elems.filter(n=>n.y>=Math.min(a.y,b.y)&&n.y<=Math.max(a.y,b.y))
        const side=(back?Math.min(...vertical.map(n=>n.x-n.w/2))-35:Math.max(...vertical.map(n=>n.x+n.w/2))+35)
          +(back?-1:1)*(i%3)*19
        const sign=back?-1:1
        path='M'+(a.x+sign*a.w/2)+' '+a.y+' H'+side+' V'+b.y+' H'+(b.x+sign*(b.w/2+2))
        x=side;y+=18
      }
      const kind=e.label==='否'||e.label==='不进入'?'other':b.kind
      link(a,b,{arrow:true,vertical:true,path,kind})
      if(e.label)labels.push({title:e.label,x,y,kind,w:Math.max(29,e.label.length*15+10),h:21})
    }
    renderCanvas()
    $('trace').innerHTML='<div id="runTip">'+esc(message)+'</div>'
  }
  function overview(){
    const model=entryControl()
    if(!recording&&model){renderControl(model);return}

    const tip=$('mapStepTip')
    const message=recording?'这是从 main 到校验和输出的流程。图上同时保留可能的分支。点节点看源码；想看某个用例实际走了哪条路，切到「运行回放」。':'这是源码阅读索引，不是完整的运行图。只显示识别到的入口、可解析的调用和判断位置；不猜测未解析的分支走向。'
    $('mapInfo').textContent=recording?'分支总览 · 示例逻辑':'源码索引 · 未执行'
    if(tip)tip.textContent=message
    if(recording){
      demoGraph((_,n)=>nodeDetail(n,'点行号可在左侧对照源码。'))
    }else{
      const paths=sourceJourney(runStart,files,symbols)
      const seen=new Set()
      const points=paths.events.filter(e=>{
        const k=e.file+':'+e.line+':'+e.title
        if(seen.has(k))return false
        seen.add(k);return /^调用 |^判断 ·|^输出结果|^未展开 /.test(e.title)
      }).slice(0,15)
      const add=(e,x,y,size=188)=>node(x,y,size,48,e.title,base(e.file)+' · L'+e.line,e.kind,e.style||'branchNode',n=>nodeDetail(n,e.tip),{file:e.file,line:e.line,hint:e.code})
      const start=add(paths.events[0],0,0,240)
      const notes=node(0,69,240,46,'可识别的阅读点','虚线是索引，不是执行顺序','other','branchNode',null)
      link(start,notes,{vertical:true,dash:true})
      points.forEach((e,i)=>{
        const b=add(e,(i%3-1)*223,145+Math.floor(i/3)*67)
        if(i<3)link(notes,b,{vertical:true,dash:true})
      })
      renderCanvas()
    }
    $('trace').innerHTML='<div id="runTip">'+esc(message)+'</div>'
  }


  function testCase(run,round){
    const route=[]
    let last=''
    const events=run.events.filter(e=>e.round===round&&e.type!=='end').map(e=>{
      const type=e.type
      const key=({
        call:'start',setup:'setup',expect:'setup',route:'choose',config:'choose',
        lookup:'choose',choices:'choose',request:'request',response:'status',raise:'status',
        failure:'eligibility',ok:'answer',return:'answer',stop:'stop',caught:'caught',
        check:'verify',verify:'verify',output:'verify',resume:'verify'
      })[type]
      // A successful decision visits both checks before the loop advances.
      const checks=type==='decision'?(e.branch==='retry'?['candidate','retry']:e.branch==='exhausted'?['candidate']:['eligibility']):[key]
      for(const step of checks)if(step!==last){route.push(step);last=step}
      return {...e,tip:type==='resume'?'当前用例结束，回到 main。此回放不继续到其他用例。':e.tip,branchKey:last,path:[...route]}
    })
    return {events,caption:'实测回放 · 第 '+round+' 轮'}
  }
  function seekRun(target,manual=true){
    const {events}=journey
    cursor=Math.min(events.length-1,Math.max(0,target))
    if(manual)selectStepFunction()
    const e=events[cursor],current=e.branchKey?nodes.find(n=>n.branchKey===e.branchKey):nodes[e.card]
    setFocus(e.file);follow(e.file,e.line)
    highlight(current,true)
    for(const b of world.querySelectorAll('[data-node]')){
      const i=+b.dataset.node
      const visited=e.path?e.path.includes(nodes[i].branchKey):i<=e.card
      b.classList.toggle('notVisited',!!e.path&&!visited)
      b.classList.toggle('passed',visited&&i!==current?.id)
      if(i===current?.id)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current')
    }
    for(const edge of world.querySelectorAll('[data-link]')){
      const [from,end]=edge.dataset.link.split('-').map(Number)
      const visited=e.path?e.path.some((k,i)=>k===nodes[end].branchKey&&e.path[i-1]===nodes[from].branchKey):end<=e.card
      edge.classList.toggle('notVisited',!!e.path&&!visited)
      edge.classList.toggle('followed',visited)
      edge.classList.toggle('mapHot',visited&&end===current?.id)
    }
    $('traceTitle').textContent=e.title
    $('traceCode').textContent=e.code.trim()
    $('traceJump').textContent=e.file+' · L'+e.line+' ←'
    $('runTip').textContent=e.tip
    $('runNumber').textContent='步骤 '+(cursor+1)+' / '+events.length
    $('runRange').setAttribute('aria-valuetext',$('runNumber').textContent)
    $('runRange').value=cursor
    $('traceBack').disabled=cursor===0
    $('traceNext').disabled=cursor===events.length-1
    $('runFirst').disabled=cursor===0
    $('runEnd').disabled=cursor===events.length-1
    const log=$('journeyLog')
    if(log){
      const output=events.slice(0,cursor+1).filter(v=>v.output).map(v=>v.output)
      log.innerHTML='<b>控制台输出</b><pre>'+esc(output.join('\n')||'等待第一轮输出…')+'</pre>'
    }
  }
  function wholeRun(){
    const recorded=recording,single=!!recorded&&round>0
    journey=single?testCase(recorded,round):recorded||sourceJourney(runStart,files,symbols)
    const {events,cards}=journey
    $('mapInfo').textContent=journey.caption
    $('runEntry').title='切换程序入口会从新入口的第一步开始'
    $('mapInfo').title=recorded?'来自与当前四份源文件完全一致的 Kotlin 示例实测。未运行你的项目。':'按保存的源码推测顺序。条件、动态调用和异步行为可能改变路径。'
    const tip=$('mapStepTip')
    if(tip){
      tip.textContent=single?'只高亮此用例已经走过的分支。可换用例对照正常返回、切换和停止。':recorded?'这是五轮测试依次运行的记录，不是单次请求的流程图。':'按已保存的源码阅读。没有执行项目，这些步骤不是实际运行记录。'
      if(recorded)tip.insertAdjacentHTML('afterend','<div id="journeyLog"></div>')
    }
    if(single)demoGraph((key,n)=>{
      const event=events.findIndex(e=>e.branchKey===key)
      if(event>=0)seekRun(event)
      else preview(n.file,n.line)
    })
    const columns=!cards?0:cards.length<=4?1:cards.length<=10?3:4
    // Consecutive rows alternate direction so no continuation crosses a node.
    let prior=null
    for(const [i,c] of (cards||[]).entries()){
      let row=Math.floor(i/columns),slot=i%columns
      const terminal=recorded&&(i===0||i===cards.length-1)
      if(recorded){
        row=i===0?-1:i===cards.length-1?5:Math.floor((i-1)/4)
        slot=i===0?0:i===cards.length-1?0:(i-1)%4
      }
      const x=(row>=0&&row%2===1?columns-1-slot:slot)*248
      const e=events[c.first],y=row*94+(terminal?(i===0?9:-9):0)
      const n=node(x,y,terminal?198:210,terminal?52:63,c.title,c.sub,c.kind,
        'runNode '+(c.style||''),()=>seekRun(c.first),
        {file:e.file,line:e.line,hint:c.title+' · '+c.sub+' · '+e.file+' L'+e.line})
      if(prior)link(prior,n,{vertical:prior.x===x,arrow:true,kind:'other'})
      prior=n
    }
    const controls=$('trace')
    controls.innerHTML='<div class="row runTop"><b id="traceTitle"></b><button id="traceJump"></button></div>'+
      '<div id="runTip"></div><pre id="traceCode"></pre>'+
      '<div class="row runKeys">'+control('runFirst','从头开始','⇤')+control('traceBack','上一步','‹')+
      control('traceNext','下一步','›')+
      '<input id="runRange" type="range" aria-label="流程进度" min="0" max="'+(events.length-1)+'" value="0">'+control('runEnd','跳到结尾','⇥')+'<small id="runNumber"></small></div>'
    $('traceJump').onclick=()=>{const v=events[cursor];preview(v.file,v.line)}
    $('traceBack').onclick=()=>seekRun(cursor-1)
    $('traceNext').onclick=()=>seekRun(cursor+1)
    $('runFirst').onclick=()=>seekRun(0)
    $('runEnd').onclick=()=>seekRun(events.length-1)
    $('runRange').oninput=e=>seekRun(+e.target.value)
    if(!single)renderCanvas()
    seekRun(cursor,false)
  }

  function paint(next){
    $('journeyLog')?.remove()
    box.classList.toggle('wholeRun',next===3)
    const noEntry=next===3&&!runStart
    $('mapEmpty').hidden=!noEntry
    $('mapWorld').hidden=noEntry
    box.querySelector('.mapZoom').hidden=noEntry
    entryMenu.hidden=next!==3||entries.length<2
    $('entryName').hidden=next!==3||entries.length!==1
    $('mapInfo').title=''
    view=next
    nodes=[];links=[];labels=[]
    box.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.view===(view===3?2:view===2?1:view))))
    $('functionDetail').hidden=view!==1&&view!==2
    $('functionDetail').textContent=view===2?'看调用关系':'看函数内部'
    $('functionDetail').title=$('functionDetail').textContent
    $('mapName').hidden=view!==0
    $('mapName').innerHTML=mark('root')+'<b>'+esc(projectData.name)+'</b>'
    $('symbolSelect').hidden=view===0||view===3
    $('mapInfo').textContent=!view?projectData.count+' 个文件 · '+symbols.length+' 个函数'+(projectData.limited?' · 已达上限':''):
      view===1?'谁调用了谁':view===2?'函数内的判断与返回':noEntry?'未识别到程序入口':''
    details.hidden=view!==0
    $('trace').hidden=view===0||noEntry
    $('logicBar').hidden=view!==3||noEntry
    caseMenu.hidden=view!==3||!recording||reading!=='replay'
    $('backControlEntry').hidden=view!==3||!drill||reading!=='overview'
    $('branchOverview').textContent=recording||(view===3&&entryControl())?'分支总览':'源码总览'
    $('branchOverview').setAttribute('aria-label',$('branchOverview').textContent)
    $('branchOverview').title=$('branchOverview').textContent
    $('branchOverview').setAttribute('aria-pressed',String(reading==='overview'))
    $('branchReplay').setAttribute('aria-pressed',String(reading==='replay'))
    $('branchReplay').textContent=recording?'运行回放':'源码跟读'
    $('branchReplay').title=$('branchReplay').textContent
    $('branchReplay').setAttribute('aria-label',$('branchReplay').textContent)
    if(!view)structure()
    else if(noEntry){
      bounds=null
      $('mapEmpty').innerHTML='<strong>未识别到程序入口</strong><p>这里用来从程序入口读到结束。普通函数不会被当成完整流程的起点。</p>'+(symbols.length?'<button class="line" id="mapOpenCalls">去看函数调用</button>':'')
      if($('mapOpenCalls'))$('mapOpenCalls').onclick=()=>paint(1)
    }
    else if(view===3){if(reading==='replay')wholeRun();else overview()}
    else{
      $('symbolSelect').value=focus.id
      trace=traceSteps({files,symbols},focus)
      if(view===1)calls();else flow()
      moveTo(0)
    }
    const tip=$('mapStepTip')
    if(tip&&(view===1||view===2))tip.textContent=trace[0]?.tip||''
    if(tip&&!view)tip.textContent='点文件在左侧打开源码。点函数名，查看它和其他函数的关系。'
  }
  // Keep the complete path anchored while inspecting a function in another view.
  function selectStepFunction(){
    const e=journey?.events[cursor]
    if(!e)return
    const d=byPath.get(e.file)?.defs.filter(d=>d.start<=e.line&&d.end>=e.line).at(-1)
    if(d)focus=d
  }
  $('functionDetail').onclick=()=>paint(view===2?1:2)
  for(const b of box.querySelectorAll('[data-view]'))b.onclick=()=>{
    const next=+b.dataset.view
    if(view===2&&next===1){paint(1);return}
    if(view!==2&&next===(view===3?2:view))return
    if(!view&&selected&&byPath.get(selected)?.defs?.length)focus=byPath.get(selected).defs[0]
    paint(next===2?3:next)
  }
  $('symbolSelect').onchange=e=>{focus=symbols[+e.target.value];paint(view||1)}
  $('zoomOut').onclick=()=>zoom(scale/1.22)
  $('zoomIn').onclick=()=>zoom(scale*1.22)
  $('zoomLabel').onclick=()=>zoom(1)
  $('fitMap').onclick=fit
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
    const rect=stage.getBoundingClientRect()
    zoom(scale*Math.exp(-e.deltaY*(e.ctrlKey ? .016 : .002)),e.clientX-rect.left,e.clientY-rect.top)
  },{passive:false})
  stage.onkeydown=e=>{
    if(view===3&&reading==='replay'&&journey&&e.target===stage){
      if(e.key==='ArrowRight')seekRun(cursor+1)
      if(e.key==='ArrowLeft')seekRun(cursor-1)
    }
    if(e.key==='0')fit()
    if(e.key==='+'||e.key==='=')zoom(scale*1.2)
    if(e.key==='-')zoom(scale/1.2)
  }
  const escape=e=>{if(wide&&e.key==='Escape'&&!document.querySelector('dialog[open]'))$('wideMap').click()}
  document.addEventListener('keydown',escape)
  const observer=new ResizeObserver(fit)
  observer.observe(stage)
  disposeMap=()=>{
    mounted=false;previewMapFile=null;$('desk').classList.remove('readingPair')
    runBookmark=runStart?{project,signature,key:runStart.key,cursor,round,reading}:null
    $('desk').classList.remove('mapSpace');observer.disconnect();document.removeEventListener('keydown',escape);disposeMap=null}
  paint(entries.length?3:0)
  if(view===3&&reading==='replay')selectStepFunction()
}
