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
    [[0,'项目结构'],[2,'逻辑流程'],[1,'函数调用']].map(([i,t])=>'<button data-view="'+i+'" '+((i===2?!entries.length:i&&!symbols.length)?'disabled':'')+'>'+t+'</button>').join('')+
    '</div><span class="grow"></span>'+control('mapChat','显示或收起 Codex','Codex')+control('compareCode','对照源码',mark('source'))+control('reloadMap','重新扫描',icon('refresh'))+control('wideMap','展开画布',mark('expand'))+'</div>'+
    '<div id="flowModes" hidden><button data-mode="3">完整流程</button><button data-mode="2" '+(symbols.length?'':'disabled')+'>单个函数</button></div>'+
    '<div class="mapSub"><div id="mapName"></div><select id="runEntry" aria-label="程序入口" hidden></select><select id="symbolSelect" aria-label="选择要读的函数">'+ordered.map(d=>'<option value="'+d.id+'">'+esc(label(d))+'</option>').join('')+'</select><small id="mapInfo"></small></div>'+
    '<div id="mapStage" tabindex="0" aria-label="图形画布，可拖动，用加减键缩放，按 0 适应窗口"><div id="mapWorld"></div>'+
    '<div class="mapZoom">'+control('zoomOut','缩小','−')+control('zoomLabel','恢复原始大小','100%')+control('zoomIn','放大','+')+control('fitMap','适应窗口',mark('fit'))+'</div></div>'+
    '<div id="mapDetails"></div><div id="trace" hidden></div>'
  const stage=$('mapStage'),world=$('mapWorld'),details=$('mapDetails')
  let view=0,focus=preferred,selected=null,trace=[],wide=false
  let scale=1,dx=0,dy=0,nodes=[],links=[],labels=[],bounds,drag=null
  // Reading is independent of the workbench editor. Keep the graph and its
  // playback position mounted while the left hand pane follows each step.
  const pair=$('mapPair'),pane=$('mapSource'),grip=$('mapGrip'),body=$('mapLines')
  let mounted=true,request=0,displayed='',activeLine=1,location=null
  function setChat(show){
    $('desk').classList.toggle('readingPair',!show)
    $('mapChat').setAttribute('aria-pressed',String(show))
  }
  $('mapChat').hidden=true
  $('mapChat').onclick=()=>setChat($('desk').classList.contains('readingPair'))
  function closeSource(){
    setChat(true)
    $('mapChat').hidden=true
    request++
    pane.hidden=grip.hidden=true
    $('compareCode').setAttribute('aria-pressed','false')
  }
  async function preview(name,line=1){
    if(!name||!mounted)return
    const token=++request
    if(pane.hidden){
      $('mapChat').hidden=false
      setChat(false)
    }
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
  $('sourceEdit').onclick=()=>{pauseRun();if(displayed)positionAt(displayed,activeLine)}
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
    pauseRun()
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
        (n.file?' data-map-file="'+esc(n.file)+'"':'')+(n.symbol!==undefined?' data-symbol="'+n.symbol+'"':'')+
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
    details.innerHTML=n?'<div class="row"><strong>'+esc(selected)+'</strong><span class="grow"></span><button class="line" id="mapOpenFile">左侧查看源码</button></div>'+
      '<div class="mapFuncs">'+defs.map(d=>'<button data-fn="'+d.id+'">'+esc(d.name)+'()</button>').join('')+'</div>':
      '<b>'+esc(projectData.name)+'</b><p>点分支折叠或展开，点文件在左侧查看源码和函数。</p>'
    if(n)$('mapOpenFile').onclick=()=>preview(selected,1)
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
  let runStart=entries.find(d=>d.key===saved?.key)||entries[0],journey=null,cursor=saved?.cursor||0,timerId=null,speed=saved?.speed||1250
  const entryMenu=$('runEntry')
  entryMenu.innerHTML=entries.map((d,i)=>'<option value="'+i+'">'+esc((d.entry?'入口 · ':'从这里读 · ')+d.name+' · '+files[d.f].path+' L'+d.start)+'</option>').join('')
  entryMenu.value=String(entries.indexOf(runStart))
  entryMenu.onchange=()=>{cursor=0;runStart=entries[+entryMenu.value];paint(3)}
  function pauseRun(){
    if(timerId!==null)clearInterval(timerId)
    timerId=null
    if($('playRun'))$('playRun').textContent=cursor===journey.events.length-1?'重新播放':'▶ 播放'
  }
  function playRun(){
    if(timerId!==null){pauseRun();return}
    if(cursor===journey.events.length-1)seekRun(0)
    if(pane.hidden)compare()
    $('playRun').textContent='Ⅱ 暂停'
    timerId=setInterval(()=>{
      if(busy||document.hidden||document.querySelector('dialog[open]')){pauseRun();return}
      seekRun(cursor+1)
    },speed)
  }
  function seekRun(target){
    const {events,recorded}=journey
    cursor=Math.min(events.length-1,Math.max(0,target))
    const e=events[cursor],current=nodes[e.card]
    if(cursor===events.length-1||timerId===null)pauseRun()
    setFocus(e.file);follow(e.file,e.line)
    highlight(current,true)
    for(const b of world.querySelectorAll('[data-node]')){
      const i=+b.dataset.node
      b.classList.toggle('passed',i<e.card)
      if(i===e.card)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current')
    }
    for(const edge of world.querySelectorAll('[data-link]')){
      const end=Number(edge.dataset.link.split('-')[1])
      edge.classList.toggle('followed',end<=e.card)
      edge.classList.toggle('mapHot',end===e.card)
    }
    $('traceTitle').textContent=e.title
    $('traceCode').textContent=e.code.trim()
    $('traceJump').textContent=e.file+' · L'+e.line+' ←'
    $('runTip').textContent=e.tip
    $('runNumber').textContent=(cursor+1)+' / '+events.length
    $('runRange').value=cursor
    $('traceBack').disabled=cursor===0
    $('traceNext').disabled=cursor===events.length-1
    $('runFirst').disabled=cursor===0
    $('runEnd').disabled=cursor===events.length-1
    const log=$('journeyLog')
    if(log){
      const output=events.slice(0,cursor+1).filter(v=>v.output).map(v=>v.output)
      log.innerHTML='<b>'+(recorded?'控制台输出 · '+output.length+' / 5':'源码阅读路径')+'</b><pre>'+esc(recorded?(output.join('\n')||'等待第一轮输出…'):events.slice(Math.max(0,cursor-3),cursor+1).map(v=>v.title).join('\n'))+'</pre>'
    }
  }
  function manualRun(target){pauseRun();seekRun(target)}
  function wholeRun(){
    const recorded=recordedJourney(runStart,files,DEMO_RECORDING)
    journey=recorded||sourceJourney(runStart,files,symbols)
    const {events,cards}=journey
    $('mapInfo').textContent=journey.caption
    $('mapInfo').title=recorded?'来自与当前四份源文件完全一致的 Kotlin 示例实测。未运行你的项目。':'按保存的源码推测顺序。条件、动态调用和异步行为可能改变路径。'
    const tip=$('mapStepTip')
    if(tip){
      tip.textContent=recorded?'这是 Kotlin 示例的一次真实运行回放。main 连续调用五次 runCase，每轮打印后都回到 main。':'按入口展开跨文件调用，并沿返回路径回到调用方。静态阅读不执行项目，分支与实际顺序可能不同。'
      tip.insertAdjacentHTML('afterend','<div id="journeyLog"></div>')
    }
    const columns=cards.length<=4?1:cards.length<=10?3:4
    // Consecutive rows alternate direction so no continuation crosses a node.
    let prior=null
    for(const [i,c] of cards.entries()){
      let row=Math.floor(i/columns),slot=i%columns
      const terminal=recorded&&(i===0||i===cards.length-1)
      if(recorded){
        row=i===0?-1:i===cards.length-1?5:Math.floor((i-1)/4)
        slot=i===0?0:i===cards.length-1?0:(i-1)%4
      }
      const x=(row>=0&&row%2===1?columns-1-slot:slot)*248
      const e=events[c.first],y=row*94+(terminal?(i===0?9:-9):0)
      const n=node(x,y,terminal?198:210,terminal?52:63,c.title,c.sub,c.kind,
        'runNode '+(c.style||''),()=>manualRun(c.first),
        {file:e.file,line:e.line,hint:c.title+' · '+c.sub+' · '+e.file+' L'+e.line})
      if(prior)link(prior,n,{vertical:prior.x===x,arrow:true,kind:'other'})
      prior=n
    }
    const player=$('trace')
    player.innerHTML='<div class="row runTop"><b id="traceTitle"></b><button id="traceJump"></button><span class="grow"></span><small id="runNumber"></small></div>'+
      '<div id="runTip"></div><pre id="traceCode"></pre>'+
      '<div class="row runKeys">'+control('runFirst','从头开始','⇤')+control('traceBack','上一步','‹')+
      '<button id="playRun" class="primary">▶ 播放</button>'+control('traceNext','下一步','›')+
      '<input id="runRange" type="range" aria-label="流程进度" min="0" max="'+(events.length-1)+'" value="0">'+control('runEnd','跳到结尾','⇥')+
      '<select id="runSpeed" aria-label="播放速度"><option value="2500">0.5×</option><option value="1250">1×</option><option value="625">2×</option><option value="312">4×</option></select></div>'
    $('runSpeed').value=String(speed)
    $('runSpeed').onchange=e=>{
      speed=+e.target.value
      if(timerId!==null){pauseRun();playRun()}
    }
    $('traceJump').onclick=()=>{pauseRun();const v=events[cursor];preview(v.file,v.line)}
    $('playRun').onclick=playRun
    $('traceBack').onclick=()=>manualRun(cursor-1)
    $('traceNext').onclick=()=>manualRun(cursor+1)
    $('runFirst').onclick=()=>manualRun(0)
    $('runEnd').onclick=()=>manualRun(events.length-1)
    $('runRange').oninput=e=>manualRun(+e.target.value)
    renderCanvas()
    seekRun(cursor)
  }

  function paint(next){
    pauseRun()
    $('journeyLog')?.remove()
    box.classList.toggle('wholeRun',next===3)
    entryMenu.hidden=next!==3
    view=next
    nodes=[];links=[];labels=[]
    box.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.view===(view===3?2:view))))
    $('flowModes').hidden=view<2
    box.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.mode===view)))
    $('mapName').hidden=view!==0
    $('mapName').innerHTML=mark('root')+'<b>'+esc(projectData.name)+'</b>'
    $('symbolSelect').hidden=view===0||view===3
    $('mapInfo').textContent=!view?projectData.count+' 个文件 · '+symbols.length+' 个函数'+(projectData.limited?' · 已达上限':''):
      view===1?'静态调用 · 最多 3 层':'静态推测 · 部分路径'
    details.hidden=view!==0
    $('trace').hidden=view===0
    if(!view)structure()
    else if(view===3)wholeRun()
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
  for(const b of box.querySelectorAll('[data-mode]'))b.onclick=()=>paint(+b.dataset.mode)
  for(const b of box.querySelectorAll('[data-view]'))b.onclick=()=>{
    if(+b.dataset.view===2&&!view){
      const local=byPath.get(selected)?.defs||[]
      focus=local[0]||symbols.find(d=>files[d.f].lines.slice(d.start-1,d.end).some(l=>/^\s*require\s*\(/.test(l)))||focus
    }else if(!view&&selected&&byPath.get(selected)?.defs?.length)focus=byPath.get(selected).defs[0]
    paint(+b.dataset.view===2?3:+b.dataset.view)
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
    if(view===3&&e.target===stage){
      if(e.key==='ArrowRight')manualRun(cursor+1)
      if(e.key==='ArrowLeft')manualRun(cursor-1)
      if(e.key===' '){e.preventDefault();playRun()}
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
    runBookmark=view===3?{project,signature,key:runStart.key,cursor,speed}:null
    pauseRun();$('desk').classList.remove('mapSpace');observer.disconnect();document.removeEventListener('keydown',escape);disposeMap=null}
  paint(saved||entries[0]?.entry?3:0)
}
