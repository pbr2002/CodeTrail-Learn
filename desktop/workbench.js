const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const base=s=>s.split('/').at(-1)
const paths={folder:'M3 6h7l2 2h9v12H3z M3 10h18',arrow:'M4 12h16m-6-6 6 6-6 6',refresh:'M20 10a8 8 0 1 0 0 5m0-11v6h-6',star:'M12 3q0 9-9 9 9 0 9 9 0-9 9-9-9 0-9-9 M19 2v5 M16 4.5h6',lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',close:'M6 6l12 12M6 18 18 6',book:'M12 20Q9 17 3 18V5q6-1 9 2 3-3 9-2v13q-6-1-9 2V7'}
const icon=k=>'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon))
let mapRead=null
let project,file,lesson,steps=[],step=0,hist=[],mode='ask',page='home',pending,busy=false,dirty=false,timer,logged=false
const expandedFolders=new Set(),openFiles=new Map(),rightTabs=new Set()
let nativeDirty=false,rightName=null,contextName=null,gridOpen=false,draggedName=null
let gridPanes=[], codexPane=null, codexSide='left'
const leftCopies=new Set()
let draggedFrom=null,highlightedPane=null
function notice(s){
  $('toast').textContent=s;$('toast').hidden=false
  clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,5200)
}
let bridge=Promise.resolve()
function api(action,args={}){
  if(action==='cancel_login'||action==='cancel_map'||action==='dirty')return sendBridge(action,args)
  const pending=bridge.then(()=>sendBridge(action,args))
  bridge=pending.catch(()=>{})
  return pending
}
async function sendBridge(action,args={}){
  const raw=await window.webkit.messageHandlers.desk.postMessage({...args,action})
  const out=JSON.parse(raw)
  if(out.error)throw Error(out.error)
  return out.data
}
async function task(fn,msg='正在读取…'){
  if(busy)return
  busy=true;$('status').textContent=msg
  const current=[...document.querySelectorAll('#code,#rightCode,.gridCode')]
  for(const e of current)e.readOnly=true
  try{await fn()}catch(e){notice(e.message||String(e))}
  finally{busy=false;$('status').textContent='';for(const e of current)e.readOnly=false}
}
function hasDrafts(){return [...openFiles.values()].some(t=>t.draft!==t.saved.text)}
function setDirty(v){
  dirty=v
  const changed=hasDrafts()||!!pending
  if(nativeDirty===changed)return
  nativeDirty=changed;api('dirty',{value:changed}).catch(()=>{})
}
function updateViewText(view,text){
  if(view.value===text)return
  const {scrollTop,scrollLeft,selectionStart,selectionEnd}=view
  view.value=text
  view.setSelectionRange(selectionStart,selectionEnd)
  view.scrollTop=scrollTop;view.scrollLeft=scrollLeft
}
function renderSplit(){
  const right=openFiles.get(rightName),visible=page==='edit'&&!!right
  $('rightEditor').hidden=$('editorSplitGrip').hidden=!visible
  $('editorLayout').classList.toggle('split',visible)
  if(!visible)return
  const e=$('rightCode'),name=rightName
  updateViewText(e,right.draft)
  const save=$('rightSave')
  editorActions(save,right.draft!==right.saved.text)
  bindSecondary(e,name,save,renderSplit)
  wireCodexEditor(e,'right')
}
function leftNames(){return [...openFiles.keys()].filter(n=>!rightTabs.has(n)||leftCopies.has(n))}
async function openAtRight(name,keepLeft=false){
  if(!openFiles.has(name)){
    const saved=await api('read',{name})
    openFiles.set(name,{saved,draft:saved.text})
  }
  const other=leftNames().find(n=>n!==name)
  rightTabs.add(name);rightName=name
  if(page!=='edit'||(!keepLeft&&file?.name===name&&other))await edit(other||name)
  else {drawTabs();renderSplit()}
}
async function copyToLeft(name){
  if(rightTabs.has(name))leftCopies.add(name)
  await edit(name)
}
async function copyToRight(name){
  if(leftNames().includes(name))leftCopies.add(name)
  await openAtRight(name,true)
}
function removeRight(name){
  rightTabs.delete(name)
  if(rightName===name)rightName=[...rightTabs].at(-1)||null
}
function editorActions(save,changed){
  save.hidden=save.parentElement.hidden=!changed
}
function bindSecondary(e,name,save,redraw){
  e.oninput=()=>{
    const t=openFiles.get(name)
    if(!t)return
    t.draft=e.value
    const left=$('code')
    if(file?.name===name&&left&&left.value!==t.draft){
      updateViewText(left,t.draft);left.dispatchEvent(new Event('input'))
    }
    const changed=t.draft!==t.saved.text
    setDirty(dirty);drawTabs();editorActions(save,changed)
    if(gridOpen)for(const pane of $('gridTiles').children){
      for(const label of pane.querySelectorAll('.fileTabOpen'))if(label.title===name)label.querySelector('b').hidden=!changed
      if(pane.dataset.file!==name)continue
      const copy=pane.querySelector('textarea')
      if(copy!==e)updateViewText(copy,t.draft)
      editorActions(pane.querySelector('.gridSave'),changed)
    }
  }
  e.onkeydown=ev=>{
    if(ev.key==='Tab'){
      ev.preventDefault();e.setRangeText('    ',e.selectionStart,e.selectionEnd,'end');e.oninput()
    }
    if(ev.metaKey&&ev.key==='s'){ev.preventDefault();if(!save.hidden)save.click()}
  }
  save.onclick=()=>task(async()=>{
    const t=openFiles.get(name)
    if(!t||t.draft===t.saved.text)return
    const wasGrid=gridOpen
    await preview(t.draft,'手动修改','',[],t.draft,'',t.saved,()=>{
      if(file)editor(openFiles.get(file.name)?.draft??file.text)
      else home()
      if(wasGrid)toggleGrid(true)
      else redraw()
    })
  })
}
async function ensureFile(name){
  if(!openFiles.has(name)){
    const saved=await api('read',{name})
    openFiles.set(name,{saved,draft:saved.text})
  }
}
function paneView(name, editor){
  return {name,top:editor?.scrollTop??0,left:editor?.scrollLeft??0}
}
function newPane(names,active,editor){
  return {tabs:[...new Set([active,...names].filter(Boolean))].map(name=>paneView(name,name===active?editor:null)),active}
}
async function addPane(name){
  const leftBefore=leftNames()
  await ensureFile(name)
  if(!gridOpen&&!rightName){await openAtRight(name,file?.name===name);return}
  if(!gridOpen)gridPanes=[newPane(leftBefore,file?.name,$('code')),newPane([...rightTabs],rightName,$('rightCode'))]
  if(gridPanes.length>=6){notice('最多同时显示六栏，请先关闭一栏。');return}
  const fresh=newPane([],name)
  fresh.weight=gridPanes.reduce((sum,p)=>sum+(p.weight??1),0)/Math.max(1,gridPanes.length)||1
  gridPanes.push(fresh);toggleGrid(true)
  $('gridTiles').scrollLeft=$('gridTiles').scrollWidth
}
async function showPaneFile(index,name){
  const target=gridPanes[index]
  if(!target||target.active===name)return
  await ensureFile(name)
  if(!target.tabs.some(v=>v.name===name))target.tabs.push(paneView(name))
  target.active=name;codexPane=target
  renderGrid();updateContext()
}
let locateTimer
async function locateGridFile(name){
  const tiles=$('gridTiles')
  const matching=gridPanes.flatMap((pane,i)=>pane.tabs.some(v=>v.name===name)?[i]:[])
  const viewport=tiles.getBoundingClientRect()
  const visible=matching.find(i=>{
    const r=tiles.querySelector('[data-pane="'+i+'"]')?.getBoundingClientRect()
    return gridPanes[i].active===name&&r&&r.left>=viewport.left&&r.right<=viewport.right
  })
  const index=visible??matching[0]??0
  await showPaneFile(index,name)
  const tile=tiles.querySelector('[data-pane="'+index+'"]')
  if(!tile)return
  codexPane=gridPanes[index];updateContext()
  const target=tile.getBoundingClientRect()
  if(target.left<viewport.left||target.width>tiles.clientWidth)tiles.scrollLeft+=target.left-viewport.left
  else if(target.right>viewport.right)tiles.scrollLeft+=target.right-viewport.right
  clearTimeout(locateTimer)
  for(const t of tiles.querySelectorAll('.locatedPane'))t.classList.remove('locatedPane')
  void tile.offsetWidth
  tile.classList.add('locatedPane')
  locateTimer=setTimeout(()=>tile.classList.remove('locatedPane'),850)
}
async function closePaneTab(index,name){
  const target=gridPanes[index]
  target.tabs=target.tabs.filter(v=>v.name!==name)
  if(target.tabs.length){
    if(target.active===name)target.active=target.tabs.at(-1).name
    renderGrid()
    return
  }
  gridPanes.splice(index,1)
  if(gridPanes.length>1||gridPanes[0]?.tabs.length>1){renderGrid();return}
  await mergePanes(gridPanes[0]?.active)
}
async function mergePanes(chosen=file?.name??[...openFiles.keys()][0]){
  rightTabs.clear();leftCopies.clear();rightName=null;gridPanes=[]
  toggleGrid(false)
  if(chosen)await edit(chosen)
  else home()
}
function fileTabMarkup(name,index,current,changed,closeLabel='关闭 '+base(name)){
  return '<div class="fileTab '+(current?'selected':'')+'"><button class="fileTabOpen" data-open="'+index+'" title="'+esc(name)+'" '+(current?'aria-current="page"':'')+'><span>'+esc(base(name))+'</span><b aria-label="未保存" '+(changed?'':'hidden')+'>•</b></button><button class="fileTabClose" data-close="'+index+'" aria-label="'+esc(closeLabel)+'">×</button></div>'
}
const paneMinWidth=120
function gridTrackSizes(){
  $('gridTiles').style.gridTemplateColumns=gridPanes.map(p=>'minmax('+paneMinWidth+'px,'+(p.weight??1)+'fr)').join(' 5px ')
}
function createGridGrip(index){
  const grip=document.createElement('div')
  grip.className='gridGrip';grip.tabIndex=0
  grip.setAttribute('role','separator')
  grip.setAttribute('aria-orientation','vertical')
  grip.setAttribute('aria-label','调整第 '+index+' 栏和第 '+(index+1)+' 栏的宽度')
  const widths=()=>[...$('gridTiles').querySelectorAll('.gridTile')].map(e=>e.getBoundingClientRect().width)
  const resize=(sizes,delta)=>{
    const before=sizes[index-1],after=sizes[index]
    const change=Math.max(paneMinWidth-before,Math.min(after-paneMinWidth,delta))
    // Keep the total width of the two neighbors constant so other panes stay put.
    sizes.forEach((w,i)=>{gridPanes[i].weight=i===index-1?w+change:i===index?w-change:w})
    gridTrackSizes()
    grip.setAttribute('aria-valuenow',Math.round(100*(before+change)/(before+after)))
  }
  grip.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault();grip.focus({preventScroll:true});grip.setPointerCapture(e.pointerId)
    const x=e.clientX,sizes=widths()
    grip.onpointermove=ev=>resize(sizes,ev.clientX-x)
  }
  grip.onlostpointercapture=()=>{grip.onpointermove=null}
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault();resize(widths(),e.key==='ArrowLeft'?-16:16)
  }
  return grip
}
function renderGrid(){
  const tiles=$('gridTiles'),merge=$('mergePanes')
  const scroll=tiles.scrollLeft
  for(const tile of tiles.children){
    const view=tile.paneView
    const e=tile.querySelector('textarea')
    if(view&&e.offsetHeight){view.top=e.scrollTop;view.left=e.scrollLeft}
  }
  tiles.replaceChildren()
  gridTrackSizes()
  gridPanes.forEach((pane,index)=>{
    const view=pane.tabs.find(v=>v.name===pane.active)
    if(!view)return
    const {name}=view,t=openFiles.get(name),tile=document.createElement('section')
    tile.className='gridTile';tile.dataset.file=name;tile.dataset.pane=index;tile.paneView=view
    const tabs=pane.tabs.map((v,i)=>{
      const tab=openFiles.get(v.name)
      return fileTabMarkup(v.name,i,v.name===name,tab.draft!==tab.saved.text,'关闭 '+base(v.name)+' 在此分栏的标签')
    }).join('')
    tile.innerHTML='<div class="gridPaneTabs fileTabsStrip" aria-label="第 '+(index+1)+' 栏文件标签">'+tabs+'</div><textarea class="gridCode" aria-label="'+esc(base(name))+' 代码编辑器" spellcheck="false" wrap="off"></textarea><div class="editorActions" hidden><button type="button" class="primary gridSave" hidden>预览修改</button></div>'
    const e=tile.querySelector('textarea'),save=tile.querySelector('.gridSave'),bar=tile.querySelector('.gridPaneTabs')
    for(const label of bar.querySelectorAll('.fileTabOpen')){
      const v=pane.tabs[+label.dataset.open]
      bindDrag(label,v.name,index)
      label.onclick=()=>v.name===pane.active?e.focus():navigate(()=>showPaneFile(index,v.name))
      label.oncontextmenu=ev=>tabContext(ev,v.name)
    }
    for(const close of bar.querySelectorAll('.fileTabClose')){
      const v=pane.tabs[+close.dataset.close]
      close.onclick=()=>navigate(()=>closePaneTab(index,v.name))
    }
    e.value=t.draft;editorActions(save,t.draft!==t.saved.text)
    bindSecondary(e,name,save,renderGrid)
    wireCodexEditor(e,'grid',pane)
    if(index===0)bar.append(merge)
    if(index>0)tiles.append(createGridGrip(index))
    tiles.append(tile)
    const picked=bar.querySelector('.selected')
    if(picked.offsetLeft+picked.offsetWidth>bar.clientWidth)bar.scrollLeft=picked.offsetLeft+picked.offsetWidth-bar.clientWidth
    e.scrollTop=view.top;e.scrollLeft=view.left
    e.onscroll=()=>{view.top=e.scrollTop;view.left=e.scrollLeft}
  })
  tiles.scrollLeft=scroll
}
function toggleGrid(on){
  if(on&&!gridPanes.length)return
  gridOpen=on
  $('editorLayout').hidden=on;$('multiEditor').hidden=!on
  if(on){renderGrid();pickNav('home')}
  else pickNav(page==='history'||page==='lesson'?'history':'home')
  syncCodexButtons()
  updateContext()
}
function bindDrag(node,name,from=null){
  node.draggable=true
  node.ondragstart=e=>{
    if(busy||pending){e.preventDefault();return}
    draggedName=name;draggedFrom=from
    e.dataTransfer.effectAllowed='move'
    e.dataTransfer.setData('application/x-study-code-file',name)
    $('dropNewPane').hidden=false
  }
  node.ondragend=clearDrag
}
function highlightDrop(pane,label=''){
  if(highlightedPane!==pane){
    if(highlightedPane){highlightedPane.classList.remove('dropTarget');delete highlightedPane.dataset.dropLabel}
    highlightedPane=pane
  }
  if(pane){pane.dataset.dropLabel=label;pane.classList.add('dropTarget')}
}
function clearDrag(){
  draggedName=null;draggedFrom=null
  $('dropNewPane').hidden=true;$('dropNewPane').classList.remove('hot')
  highlightDrop(null)
}
function paneSource(pane){
  if(pane?.classList.contains('gridTile'))return +pane.dataset.pane
  return pane?.id==='rightEditor'?'right':pane?.id==='leftEditor'?'left':null
}
function paneAt(e){
  return e.target.closest('.gridTile,#rightEditor,#leftEditor')
}
function isEdge(e){
  const r=$('workspace').getBoundingClientRect()
  return e.clientX>=r.right-Math.max(56,Math.min(100,r.width*.22))
}
function setupPaneDrop(){
  const zone=$('workspace')
  zone.ondragover=e=>{
    if(!draggedName||busy)return
    e.preventDefault();e.dataTransfer.dropEffect='move'
    const edge=isEdge(e),pane=paneAt(e)
    const valid=pane&&paneSource(pane)!==draggedFrom
    $('dropNewPane').classList.toggle('hot',edge)
    highlightDrop(!edge&&valid?pane:null,draggedFrom===null?'松开在此栏打开':e.altKey?'松开复制到此栏':'松开移到此栏')
  }
  zone.ondragleave=e=>{
    if(e.relatedTarget&&zone.contains(e.relatedTarget))return
    const r=zone.getBoundingClientRect()
    if(!e.relatedTarget&&e.clientX>r.left&&e.clientX<r.right&&e.clientY>r.top&&e.clientY<r.bottom)return
    $('dropNewPane').classList.remove('hot')
    highlightDrop(null)
  }
  zone.ondrop=e=>{
    if(!draggedName||busy)return
    e.preventDefault()
    const name=draggedName,from=draggedFrom,edge=isEdge(e),pane=paneAt(e),copy=e.altKey
    clearDrag()
    if(edge){navigate(()=>addPane(name));return}
    if(pane?.classList.contains('gridTile')){
      const to=+pane.dataset.pane
      if(to===from)return
      navigate(async()=>{
        const source=gridPanes[from]?.tabs.find(v=>v.name===name)
        if(!copy&&source){
          const destination=gridPanes[to]
          if(!destination.tabs.some(v=>v.name===name))destination.tabs.push(source)
          destination.active=name
          await closePaneTab(from,name)
        }else await showPaneFile(to,name)
      })
    }else if(pane?.id==='rightEditor'&&from!=='right'){
      navigate(async()=>{
        if(copy||from!=='left')return copyToRight(name)
        const left=[...new Set([file?.name,...leftNames()].filter(Boolean))]
        if(left.length===1&&rightName)return mergePanes(name)
        leftCopies.delete(name)
        await openAtRight(name)
      })
    }else if(pane?.id==='leftEditor'&&from!=='left'){
      navigate(async()=>{
        if(copy||from!=='right')return copyToLeft(name)
        if(rightTabs.size===1)return mergePanes(name)
        removeRight(name);leftCopies.delete(name)
        await edit(name)
      })
    }
  }
}
function hideTabMenu(){$('tabContext').hidden=true;contextName=null}
function tabContext(e,name){
  if(!name||busy)return
  e.preventDefault()
  contextName=name
  const menu=$('tabContext');menu.hidden=false
  menu.style.left=Math.max(0,Math.min(e.clientX,innerWidth-menu.offsetWidth-8))+'px'
  menu.style.top=Math.max(0,Math.min(e.clientY,innerHeight-menu.offsetHeight-8))+'px'
  $('openRight').focus()
}
function setupSplitGrip(){
  const grip=$('editorSplitGrip'),layout=$('editorLayout')
  const set=x=>{
    const r=layout.getBoundingClientRect()
    const fraction=Math.min(0.75,Math.max(0.25,(x-r.left)/r.width))
    layout.style.setProperty('--split-left',(fraction*100).toFixed(1)+'%')
    grip.setAttribute('aria-valuenow',Math.round(fraction*100))
  }
  grip.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault();grip.setPointerCapture(e.pointerId)
    grip.onpointermove=m=>set(m.clientX)
  }
  grip.onlostpointercapture=()=>{grip.onpointermove=null}
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault()
    const r=layout.getBoundingClientRect(),pos=grip.getBoundingClientRect().left
    set(e.key==='Home'?r.left:e.key==='End'?r.right:pos+(e.key==='ArrowLeft'?-16:16))
  }
}
function drawTabs(){
  const active=page==='edit'||page==='preview'?file?.name:null
  const left=leftNames()
  if(active&&!left.includes(active))left.unshift(active)
  function strip(root,names,current,side){
    root.hidden=!names.length
    root.innerHTML=names.map((name,i)=>{
      const t=openFiles.get(name)
      return fileTabMarkup(name,i,name===current,t.draft!==t.saved.text)
    }).join('')
    root.querySelector('.selected')?.scrollIntoView({block:'nearest',inline:'nearest'})
    root.onclick=e=>{
      const b=e.target.closest('button')
      if(!b||busy)return
      const name=names[+(b.dataset.open??b.dataset.close)]
      if(b.dataset.close!==undefined){
        if(!leftCopies.has(name)||!rightTabs.has(name))closeFile(name)
        else navigate(async()=>{
          if(side==='right'){removeRight(name);leftCopies.delete(name);drawTabs();renderSplit();return}
          leftCopies.delete(name)
          if(file?.name!==name){drawTabs();return}
          const next=leftNames()[0]
          if(next)await edit(next)
          else {removeRight(name);await edit(name)}
        })
      }
      else if(page==='map'&&previewMapFile)previewMapFile(name)
      else if(side==='right'){rightName=name;codexSide='right';drawTabs();renderSplit();updateContext()}
      else if(page!=='edit'||file?.name!==name)navigate(()=>edit(name))
    }
    for(const b of root.querySelectorAll('[data-open]'))bindDrag(b,names[+b.dataset.open],side)
    root.oncontextmenu=e=>{
      const b=e.target.closest('.fileTab')?.querySelector('[data-open]')
      if(b)tabContext(e,names[+b.dataset.open])
    }
  }
  strip($('fileTabs'),left,active,'left')
  strip($('rightTabs'),[...rightTabs],rightName,'right')
}
function closeFile(name){
  const t=openFiles.get(name)
  if(!t)return
  const active=file?.name===name && (page==='edit'||page==='preview')
  const remove=async()=>{
    openFiles.delete(name)
    leftCopies.delete(name)
    for(const p of gridPanes){p.tabs=p.tabs.filter(v=>v.name!==name);if(p.active===name)p.active=p.tabs[0]?.name}
    gridPanes=gridPanes.filter(p=>p.tabs.length)
    if(rightTabs.has(name)){removeRight(name);renderSplit()}
    if(file?.name===name)file=null
    if(active){
      const next=leftNames()[0]??[...openFiles.keys()][0]
      if(next)await edit(next)
      else home()
    }else{setDirty(dirty);drawTabs()}
  }
  if(t.draft!==t.saved.text||(active&&pending))
    modal('关闭未保存的标签？','<p>'+esc(base(name))+' 的未保存编辑或预览会丢失，其他标签不受影响。</p>',()=>task(remove),'放弃并关闭')
  else task(remove)
}
function modal(title,content,fn,label='确定'){
  $('caption').textContent=title
  $('body').innerHTML=content+'<div class="row"><button id="cancel">取消</button><button id="ok" class="primary">'+label+'</button></div>'
  $('cancel').onclick=$('close').onclick=()=>$('modal').close()
  $('ok').onclick=()=>{$('modal').close();fn()}
  $('modal').showModal();$('modal').scrollTop=0
}
function navigate(fn){
  if(busy)return
  if(pending)modal('离开当前预览？','<p>这份预览会丢失，已打开文件中的手动编辑会保留。</p>',()=>task(fn),'放弃并继续')
  else task(fn)
}
function pickNav(active){
  for(const id of ['home','projectMap','history']){
    const button=$(id)
    button.classList.toggle('picked',id===active)
    if(id===active)button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  }
}
function show(name){
  if(disposeMap)disposeMap()
  clearTimeout(timer);$('toast').hidden=true
  mapFocus='';mapHint='';recordFocus=''
  resetHint()
  page=name;pending=null;lesson=null;codexSide='left';setDirty(false)
  if(gridOpen)toggleGrid(false)
  $('main').scrollTop=0
  pickNav(name==='history'||name==='lesson'?'history':name==='map'?'projectMap':'home')
  $('prompt').value=''
  $('chat').innerHTML=''
  syncCodexButtons()
  setMode('ask');drawTabs();renderSplit()
}
function activeCodeEditor(){
  if(page!=='edit')return null
  if(gridOpen){
    const selected=gridPanes.includes(codexPane)?codexPane:gridPanes[0]
    const tile=$('gridTiles').querySelector('[data-pane="'+gridPanes.indexOf(selected)+'"]')
    if(!tile)return null
    return {e:tile.querySelector('textarea'),tab:openFiles.get(tile.dataset.file)}
  }
  if(codexSide==='right'&&rightName&&!$('rightEditor').hidden)return {e:$('rightCode'),tab:openFiles.get(rightName)}
  return {e:$('code'),tab:openFiles.get(file?.name)}
}
function wireCodexEditor(e,side,pane=null){
  const focus=()=>{codexSide=side;if(pane)codexPane=pane;updateContext()}
  e.onfocus=e.onselect=e.onkeyup=e.onmouseup=focus
}
function syncCodexButtons(){
  $('modify').disabled=page==='preview'
  $('send').disabled=(page==='history'&&mode!=='propose')||page==='preview'||(['home','map'].includes(page)&&!project)
  $('modify').title=page==='preview'?'先处理当前预览':page==='lesson'?'从原项目的最新版本继续修改':'先选择发送范围，再生成修改预览'
}
function setMode(m){
  mode=m
  syncCodexButtons()
  $('explain').classList.toggle('picked',m==='ask')
  $('modify').classList.toggle('picked',m==='propose')
  $('send').innerHTML='发送 '+icon('arrow')
  updateContext()
}
// The suggestion is only a placeholder. Never put it in a request until accepted.
let mapHint='',hintScope='',followUp='',dismissed=false,composing=false
function resetHint(){
  hintScope='';followUp='';dismissed=false
}
function promptContext(){
  if(mode!=='ask'||$('send').disabled)return ['','']
  if(page==='map')return [mapFocus,mapHint]
  if(page==='edit'){
    const {e,tab}=activeCodeEditor()||{}
    if(!e||!tab||e.selectionStart===e.selectionEnd||e.selectionEnd-e.selectionStart>12000)return ['','']
    const part=e.value.slice(e.selectionStart,e.selectionEnd)
    if(!part.trim())return ['','']
    const ask=/\b(if|else|when|switch)\b/.test(part)?'能举两个输入，分别走一遍不同的分支吗？':
      /\b(for|while)\b/.test(part)?'能逐轮列出循环里变量的值吗？':
      /\breturn\b/.test(part)?'能举个例子，逐步算出返回值吗？':'能用一个例子讲讲这段代码怎么处理数据吗？'
    return [[tab.saved.name,e.selectionStart,part],ask]
  }
  if(page==='lesson'&&lesson){
    const row=document.querySelector('.selectedRow')
    const ask=row?'这一行里的值是怎么算出来的？':'能举个例子，对比修改前后的结果吗？'
    return [[lesson.id,step,row?.textContent],ask]
  }
  if(page==='home'&&project)return [project.name,'这个项目从哪里启动，第一步做了什么？']
  return ['','']
}
function refreshHint(){
  const [scope,local]=promptContext()
  const key=JSON.stringify([page,mode,scope,local])
  if(key!==hintScope){resetHint();hintScope=key}
  const field=$('prompt'),button=$('takeHint')
  const hint=dismissed||composing||field.value?'':followUp||local
  field.placeholder=hint||(mode==='ask'?'输入你的问题…':'用一句话说你想怎么改…')
  field.classList.toggle('hasHint',!!hint)
  button.hidden=!hint
  if(hint)field.setAttribute('aria-describedby','takeHint')
  else field.removeAttribute('aria-describedby')
}
function takeHint(){
  const field=$('prompt')
  if(composing||field.value||$('takeHint').hidden)return
  field.value=field.placeholder
  field.focus()
  field.setSelectionRange(field.value.length,field.value.length)
  field.dispatchEvent(new Event('input',{bubbles:true}))
}
function finishQuestion(question,result,scope){
  const field=$('prompt')
  if(field.value.trim()===question)field.value=''
  refreshHint()
  if(scope===hintScope){
    const next=result.follow_up
    followUp=next&&next!==question&&next!==result.check?next:''
    dismissed=!followUp&&promptContext()[1]===question
    refreshHint()
  }
}
function updateContext(){
  refreshHint()
  const active=activeCodeEditor(),e=active?.e,name=active?.tab?.saved.name
  const hint=scopeHint()
  if(hint&&(!e||e.selectionStart===e.selectionEnd)){$('context').textContent=hint;return}
  if(project&&mode==='propose'&&(!e||e.selectionEnd===e.selectionStart)){
    $('context').textContent='项目范围 · 下一步确认文件，先预览再写入';return
  }
  if(e&&name){
    $('context').textContent=e.selectionEnd>e.selectionStart?base(name)+' · 将发送选中的 '+(e.selectionEnd-e.selectionStart)+' 个字符':base(name)+' · 先选中要'+(mode==='propose'?'改的':'问的')+'几行代码'
    return
  }
  $('context').textContent=page==='home'?(project?'项目范围 · '+project.name+' · 先确认文件':'请先打开项目'):page==='lesson'?(document.querySelector('.selectedRow')?'只问选中行 · 再点取消':'将发送本步差异 · 点一行可缩小范围'):page==='preview'?'本次建议':'请先打开一份课程'
}
function intro(title,body,questions){
  $('chat').innerHTML='<h3>'+esc(title)+'</h3><p>'+esc(body)+'</p>'+questions.map(t=>'<button class="suggest">'+esc(t)+'</button>').join('')
  $('chat').querySelectorAll('button').forEach(b=>b.onclick=()=>{$('prompt').value=b.textContent;refreshHint();$('prompt').focus()})
}
function home(){
  show('home')
  $('main').innerHTML='<div class="page front"><h1>打开项目，开始读代码</h1>'+
    '<p>在「功能架构」看项目分工，在「学习路线」按步骤对照源码。</p>'+
    '<div class="row"><button id="openHere" class="primary">'+icon('folder')+' 打开项目</button></div></div>'
  $('openHere').disabled=document.body.classList.contains('starting')
  $('openHere').onclick=choose
  intro('用 Codex 读代码','打开项目后，可以提问或预览代码修改。',[])
}
function drawTree(){
  $('refresh').hidden=!project
  if(!project){
    $('tree').innerHTML='<div class="empty">还没有打开文件夹。<p>选择你的代码目录，文件会列在这里。</p><button class="line" id="chooseLeft">'+icon('folder')+' 选择文件夹</button></div>'
    $('chooseLeft').disabled=document.body.classList.contains('starting')
    $('chooseLeft').onclick=choose;return
  }
  $('rootName').textContent=project.name
  $('tree').innerHTML='<input id="filter" placeholder="搜索文件或路径"><div id="files"></div>'
  $('filter').oninput=drawFiles;drawFiles()
}
function drawFiles(){
  if(!project)return
  const query=$('filter').value.trim().toLowerCase()
  const items=project.files.filter(x=>x.toLowerCase().includes(query))
  const root={children:new Map(),files:[]}
  for(const path of items){
    const parts=path.split('/'),name=parts.pop()
    let node=root, key=''
    for(const segment of parts){
      key+=(key?'/':'')+segment
      if(!node.children.has(segment))node.children.set(segment,{key,children:new Map(),files:[]})
      node=node.children.get(segment)
    }
    node.files.push({name,path})
  }
  const buttons=new Map()
  const sorted=(a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'})
  function render(node){
    const dirs=[...node.children].sort(([a],[b])=>sorted(a,b)).map(([name,n])=>
      '<details data-folder="'+esc(n.key)+'" '+(query||expandedFolders.has(n.key)?'open':'')+'><summary title="'+esc(n.key)+'"><span class="chevron" aria-hidden="true">›</span>'+icon('folder')+'<span>'+esc(name)+'</span></summary><div class="branch">'+render(n)+'</div></details>')
    const leaves=node.files.sort((a,b)=>sorted(a.name,b.name)).map(({name,path})=>{
      const i=buttons.size;buttons.set(String(i),path)
      return '<button class="file '+(file?.name===path?'picked':'')+'" data-i="'+i+'" title="'+esc(path)+'"><em>'+esc(name.split('.').at(-1).slice(0,3).toUpperCase())+'</em><span>'+esc(name)+'</span></button>'
    })
    return dirs.join('')+leaves.join('')
  }
  $('files').innerHTML=render(root)+(items.length?'':'<p>没有可显示的源码文件。</p>')+
    (project.files.length>=2500?'<small>仅显示前 2500 个文件，可打开更小的目录。</small>':'')
  for(const d of $('files').querySelectorAll('details'))d.firstElementChild.onclick=(e)=>{
    e.preventDefault()
    d.open=!d.open
    if(query)return
    if(d.open)expandedFolders.add(d.dataset.folder)
    else expandedFolders.delete(d.dataset.folder)
  }
  for(const b of $('files').querySelectorAll('button[data-i]'))bindDrag(b,buttons.get(b.dataset.i))
  $('files').oncontextmenu=e=>{const b=e.target.closest('button[data-i]');if(b)tabContext(e,buttons.get(b.dataset.i))}
  $('files').onclick=e=>{const b=e.target.closest('button[data-i]');if(b)navigate(()=>{const n=buttons.get(b.dataset.i);if(page==='map'&&previewMapFile)return previewMapFile(n);if(gridOpen)return locateGridFile(n);return rightTabs.has(n)?openAtRight(n):edit(n)})}
}
function configureSidebar(id,variable,minimum,cap,direction){
  const handle=$(id),otherSelector=direction===1?'#assistant':'aside'
  const maximum=()=>Math.max(minimum,Math.min(cap,window.innerWidth-document.querySelector(otherSelector).getBoundingClientRect().width-300))
  const width=()=>Math.round(handle.parentNode.getBoundingClientRect().width)
  const set=(value)=>{
    const n=Math.round(Math.max(minimum,Math.min(maximum(),value)))
    $('desk').style.setProperty(variable,n+'px')
    handle.setAttribute('aria-valuenow',n)
    handle.setAttribute('aria-valuemax',maximum())
  }
  handle.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault()
    const initial=e.clientX, was=width()
    handle.setPointerCapture(e.pointerId)
    handle.onpointermove=m=>set(was+direction*(m.clientX-initial))
  }
  handle.onlostpointercapture=()=>{handle.onpointermove=null}
  handle.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault()
    set(e.key==='Home'?minimum:e.key==='End'?maximum():width()+direction*(e.key==='ArrowLeft'?-16:16))
  }
  handle.ondblclick=()=>{ $('desk').style.removeProperty(variable);handle.setAttribute('aria-valuenow',width()) }
  window.addEventListener('resize',()=>{
    if($('desk').style.getPropertyValue(variable))set(width())
    else handle.setAttribute('aria-valuenow',width())
  })
  handle.setAttribute('aria-valuenow',width())
  handle.setAttribute('aria-valuemax',maximum())
}
function choose(after,origin){
  const openProject=async()=>{
    const result=await api('choose')
    if(!result)return
    runForProject=false;mapRead=null;project=result;file=null;rightName=null;rightTabs.clear();leftCopies.clear();gridPanes=[];openFiles.clear();expandedFolders.clear();drawTree();home()
    if(!result.files.length){notice('未找到支持的源码文件。请选一个包含源码的目录。');return}
    if(typeof after==='function'){
      if(origin)await load(origin.id)
      await after();return
    }
    const scan=await api('sources',{complete:true})
    await showProjectMap(null,scan,true)
  }
  if(busy)return
  if(hasDrafts()||pending)modal('切换项目？','<p>打开另一个项目会关闭当前标签并放弃未保存的编辑。如果取消文件夹选择，当前项目不变。</p>',()=>task(openProject),'继续选择项目')
  else task(openProject)
}
function syntax(s){
  const re=/(\/\/.*|#.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(fun|val|var|class|return|if|else|private|public|static|int|void|def|import|from|as|in|for|while|try|catch|throw|async|await|function|let|const|export|true|false|nil|null|new|enum|when|package)\b|\b(\d+)\b/g
  let pos=0,html=''
  for(const m of s.matchAll(re)){
    html+=esc(s.slice(pos,m.index))+'<span class="'+['comment','str','kw','numC'][m.slice(1).findIndex(x=>x!==undefined)]+'">'+esc(m[0])+'</span>'
    pos=m.index+m[0].length
  }
  return html+esc(s.slice(pos))+'\n'
}
async function edit(name,reload=false){
  let tab=openFiles.get(name)
  if(!tab||reload){
    const saved=await api('read',{name})
    tab={saved,draft:saved.text};openFiles.set(name,tab)
  }
  const parents=name.split('/');parents.pop()
  parents.reduce((p,part)=>{const key=p?p+'/'+part:part;expandedFolders.add(key);return key},'')
  file=tab.saved;editor(tab.draft)
}
function editor(text){
  show('edit');drawFiles()
  $('main').innerHTML='<div class="editor"><pre id="gutter"></pre><pre id="syntax" aria-hidden="true"></pre><textarea id="code" aria-label="代码编辑器" wrap="off" spellcheck="false" autocapitalize="off" autocorrect="off"></textarea></div>'+
    '<div class="editorActions" hidden><button class="primary" id="save" hidden>预览修改</button></div>'
  const e=$('code')
  e.value=text
  function sync(){
    $('syntax').scrollTop=e.scrollTop;$('gutter').scrollTop=e.scrollTop;$('syntax').scrollLeft=e.scrollLeft
  }
  function paint(){
    const tab=openFiles.get(file.name),was=tab.draft!==file.text
    tab.draft=e.value
    setDirty(e.value!==file.text)
    if(was!==dirty)drawTabs()
    if(rightName===file.name)renderSplit()
    editorActions($('save'),dirty)
    $('syntax').innerHTML=syntax(e.value)
    $('gutter').textContent=e.value.split('\n').map((_,i)=>i+1).join('\n')+'\n'
    sync();updateContext()
  }
  e.oninput=paint;e.onscroll=sync;wireCodexEditor(e,'left')
  e.onkeydown=ev=>{
    if(ev.key==='Tab'){ev.preventDefault();e.setRangeText('    ',e.selectionStart,e.selectionEnd,'end');paint()}
    if(ev.metaKey&&ev.key==='s'){ev.preventDefault();$('save').click()}
  }
  $('save').onclick=()=>{if(dirty)task(()=>preview(e.value,'手动修改','',[],e.value))}
  paint()
  intro('一起读这个文件','选中几行，点「讲解」问问题。需要改代码时点「改代码」。选中了代码就只改这段；不选就从项目中找相关文件。',['请用一个例子解释这段代码','这段代码的输入和输出是什么？'])
}
function listRows(items){
  return items.map(h=>'<button class="record" data-id="'+h.id+'">'+icon('book')+'<div><span>'+esc(h.title)+'</span><small>'+esc(h.project)+' · '+new Date(h.created*1000).toLocaleDateString('zh-CN')+' · '+(h.done?'已读':'第 '+(h.step+1)+' 步')+'</small></div></button>').join('')||'<p>开始学习后，课程会保留在这里。</p>'
}
function pickHistory(e){const b=e.target.closest('[data-id]');if(b)navigate(()=>load(+b.dataset.id))}
async function refresh(){
  hist=await api('history')
  $('recent').innerHTML=listRows(hist.filter(record=>record.source!=='内置示例').slice(0,8))
  $('recent').onclick=pickHistory
}
async function historyPage(){
  await refresh();show('history')
  $('main').innerHTML='<div class="list"><h2>学习记录 · '+hist.length+'</h2><div id="insights"></div><input id="search" placeholder="按项目或课程名称搜索"><div id="records"></div></div>'
  await studyStats()
  function search(){const s=$('search').value.toLowerCase();$('records').innerHTML=listRows(hist.filter(h=>(h.title+' '+h.project).toLowerCase().includes(s)))}
  $('records').onclick=pickHistory;$('search').oninput=search;search()
  intro('从上次读到的地方继续','打开记录查看差异，点「改代码」可在原项目的最新版本上继续。也可以直接对当前项目提出修改。记录只存在这台电脑上，换电脑前请先备份。',[])
}
function sections(data){
  const records=[]
  for(const f of parsePatch(data.patch).files)for(const block of f.blocks){
    const notes=(data.lessons||[]).filter(n=>n.file===f.path&&(n.line<0?block.before:block.after).some(x=>x.n===Math.abs(n.line)))
    for(const note of notes.length?notes:[null])records.push({block,path:f.path,note})
  }
  return records
}
function compare({block,path,note}){
  function rows(sign,list){
    return list.map(r=>'<div class="'+(sign==='+'?'after':'before')+(note?.line===(sign==='+'?r.n:-r.n)?' aim':'')+'"><i>'+sign+' '+r.n+'</i><span>'+esc(r.text||' ')+'</span></div>').join('')
  }
  return '<small class="path">'+esc(path)+'</small><div class="codebox">'+(block.before.length?'<small>修改前</small>'+rows('−',block.before):'')+(block.after.length?'<small>修改后</small>'+rows('+',block.after):'')+'</div>'
}
function explanation(s){
  const [title,reason]=describeChange(s.block)
  const n=s.note
  return '<div class="insight"><div class="kicker">'+(n?'重点讲解':'本地阅读提示 · 根据片段推测')+'</div><h3>'+esc(n?.title||title)+'</h3>'+
    (n?'<p><b>原来　</b>'+esc(n.old)+'</p><p><b>现在　</b>'+esc(n.new)+'</p><p><b>例子　</b>'+esc(n.example)+'</p>':'<p>'+esc(reason)+'</p>')+
    '</div>'
}
async function load(id,reviewStep){
  const data=await api('load',{id}),items=sections(data)
  if(Number.isInteger(reviewStep))data.step=reviewStep
  show('lesson');lesson=data;steps=items;step=Math.max(0,Math.min(data.step,steps.length-1))
  syncCodexButtons();renderLesson()
  intro('问这一处改动',lesson.summary||'每次只读一处。遇到不理解的地方，直接问我。',['再简单一点，用例子讲','为什么要这样改？'])
  if(Number.isInteger(reviewStep))document.querySelector('.practice')?.scrollIntoView({block:'center'})
  if(lesson.request)userMsg(lesson.request)
  for(const m of lesson.chat)m.role==='user'?userMsg(m.body):answer(JSON.parse(m.body))
}
function renderLesson(){
  const s=steps[step]
  $('main').innerHTML='<div class="lesson"><div class="kicker">'+esc(lesson.project)+'　/　'+esc(lesson.source)+'　·　'+new Date(lesson.created*1000).toLocaleString('zh-CN')+'</div>'+
    '<h2>'+esc(lesson.title)+'</h2><div class="rail">'+steps.map((v,i)=>'<button data-step="'+i+'" class="'+(i===step?'picked':'')+'">'+(i+1)+'　'+esc(v.note?.title||base(v.path))+'</button>').join('→')+'</div>'+
    compare(s)+explanation(s)+(lesson.skipped?'<small>有 '+lesson.skipped+' 项未包含在差异中。</small>':'')+'</div>'+
    '<div class="row bottom">'+(file?'<button id="backCode">返回代码</button>':'')+'<span class="grow"></span><small>'+(step+1)+' / '+steps.length+'</small><button id="prev" '+(!step?'disabled':'')+'>上一步</button><button id="next" class="primary">'+(step+1<steps.length?'下一步 →':lesson.done?'已读 · 重新学习':'我看懂了')+'</button></div>'
  $('main').scrollTop=0
  addPractice(s)
  const rows=$('main').querySelectorAll('.before,.after')
  for(const row of rows){
    row.title='点一下，只问这一行'
    row.style.cursor='pointer'
    row.onclick=()=>{
      const selected=row.classList.contains('selectedRow')
      for(const other of rows)other.classList.remove('selectedRow')
      if(!selected)row.classList.add('selectedRow')
      updateContext()
    }
  }
  updateContext()
  const rail=document.querySelector('.rail')
  rail.onclick=e=>{const b=e.target.closest('button');if(b)move(+b.dataset.step)}
  rail.querySelector('.picked').scrollIntoView({block:'nearest',inline:'center'})
  if($('backCode'))$('backCode').onclick=()=>navigate(()=>edit(file.name))
  $('prev').onclick=()=>move(step-1)
  $('next').onclick=()=>step+1<steps.length?move(step+1):lesson.done?move(0,false):move(step,true)
}
function move(i,done=false){
  task(async()=>{
    await api('progress',{id:lesson.id,step:i,done})
    step=i;lesson.done=done;renderLesson();await refresh()
    if(done)notice('已保存学习进度。可以从「学习记录」重新打开。')
  })
}
function userMsg(text){$('chat').insertAdjacentHTML('beforeend','<p class="user">'+esc(text)+'</p>')}
function answer(a){
  $('chat').insertAdjacentHTML('beforeend','<p>'+esc(a.answer)+'</p><ol>'+a.steps.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol><p>'+esc(a.example)+'</p><div class="check">'+esc(a.check)+'</div>')
  $('chat').scrollTop=$('chat').scrollHeight
}
async function preview(text,source,summary,lessons,original,request='',target=file,onBack=null,onApplied=null){
  const q={name:target.name,sha:target.sha,text,source,summary,lessons,request,title:request||'修改 '+base(target.name)}
  const data=await api('preview',q),items=sections(data)
  show('preview');pending={q,original,data};setDirty(true)
  $('main').innerHTML='<div class="lesson"><div class="kicker">尚未写入 · '+esc(source)+'</div><h2>检查本次修改</h2><p>'+esc(summary||'确认后将更新当前文件，并把修改前后的差异保存在本机。')+'</p>'+
    items.map(s=>'<div class="preview">'+compare(s)+'</div>').join('')+'<section id="impact">正在查找关联测试…</section></div><div class="row bottom"><small>仅修改当前文件</small><span class="grow"></span><button id="reject">返回编辑</button><button id="accept" class="primary">应用修改并学习</button></div>'
  intro('先核对，再应用','尚未运行测试。应用后会把差异、需求和讲解保存在本机。',[])
  $('reject').onclick=()=>{if(!busy){if(onBack)onBack();else editor(original)}}
  const applyChange=()=>task(async()=>{
    const saved=await api('apply',q)
    openFiles.set(saved.file.name,{saved:saved.file,draft:saved.file.text});if(file?.name===saved.file.name)file=saved.file;pending=null;setDirty(false)
    await refresh();if(onApplied)await onApplied(saved);else await load(saved.id)
    notice('已写入文件，课程已保存到本机。')
  },'正在保存…')
  $('accept').onclick=()=>{
    if(busy)return
    if(pending.failed)modal('测试未通过','<p>应用后可能影响现有功能。建议先返回编辑或核对测试预期。</p>',applyChange,'仍然应用')
    else applyChange()
  }
  try{await renderImpact(q,items)}catch(e){$('impact').textContent='分析未完成。'+e.message}
}
let catalog=[],autoEfforts=[],preferenceQueue=Promise.resolve()
const effortNames={minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高',ultra:'Ultra',persistent:'持续推理'}
function option(element,value,label){
  const o=document.createElement('option');o.value=value;o.textContent=label;element.append(o)
}
function fillModelChoices(menu,selected=''){
  menu.replaceChildren();option(menu,'','Codex 自动')
  for(const model of catalog)option(menu,model.id,model.name)
  if(catalog.some(model=>model.id===selected))menu.value=selected
}
function fillEffortChoices(menu,modelId,previous){
  menu.replaceChildren();option(menu,'','默认')
  const available=catalog.find(model=>model.id===modelId)?.efforts||autoEfforts
  for(const effort of available)option(menu,effort,effortNames[effort])
  if(available.includes(previous))menu.value=previous
  menu.title=available.length?'选择推理强度':'本机暂未提供可选强度，将使用 Codex 默认'
}
function efforts(previous=$('effortChoice').value){
  fillEffortChoices($('effortChoice'),$('modelChoice').value,previous)
}
function renderMenuRows(){
  for(const [select,root] of [[$('modelChoice'),$('modelRows')],[$('effortChoice'),$('effortRows')]]){
    const list=[...select.options],focus=document.activeElement?.closest('.menuChoice')
    const prev=focus&&root.contains(focus)?focus.dataset.choice:null
    const y=root.scrollTop
    root.replaceChildren()
    for(const entry of list){
      const b=document.createElement('button'),check=document.createElement('span'),label=document.createElement('span')
      b.type='button';b.className='menuChoice';b.dataset.choice=entry.value
      b.setAttribute('aria-pressed',entry.value===select.value)
      check.className='menuCheck';check.textContent=entry.value===select.value?'✓':''
      check.setAttribute('aria-hidden','true')
      label.textContent=entry.textContent;b.append(check,label)
      b.onclick=()=>{select.value=entry.value;select.dispatchEvent(new Event('change'))}
      root.append(b)
    }
    root.scrollTop=y
    if(prev!==null)[...root.children].find(b=>b.dataset.choice===prev)?.focus({preventScroll:true})
  }
}
function refreshModelCaption(){
  const name=$('modelChoice').selectedOptions[0]?.textContent||'Codex 自动'
  const effort=$('effortChoice').value
  const phrase=name+' · '+(effortNames[effort]||'默认')
  $('modelCaption').textContent=phrase
  $('modelSummary').title=phrase
  $('effortInfo').textContent=effort==='persistent'?'此档位仍只发送一次请求，不会启动后台任务。':''
  renderMenuRows()
}
function rememberModels(){
  refreshModelCaption()
  const payload={model:$('modelChoice').value,effort:$('effortChoice').value}
  preferenceQueue=preferenceQueue.then(async()=>{
    while(busy)await new Promise(resolve=>setTimeout(resolve,40))
    await api('set_model_preferences',payload)
  }).catch(e=>notice('未能记住本次选择：'+(e.message||String(e))))
}
async function configureModels(){
  const result=await api('models')
  catalog=result?.models||[];autoEfforts=result?.auto_efforts||[]
  fillModelChoices($('modelChoice'),result?.saved?.model)
  efforts(result?.saved?.effort||'');refreshModelCaption()
  $('modelChoice').onchange=()=>{efforts();rememberModels()}
  $('effortChoice').onchange=rememberModels
}
function routeNotice(message,button){
  const bar=$('mapJob')
  bar.innerHTML='<span role="status">'+esc(message)+'</span>'+button
  bar.hidden=false
  if($('analysisText'))$('analysisText').textContent=message
}

function mapRetry(opening,selection,title,detail){
  routeNotice(title+'。'+detail,'<button class="line" id="retryMap">检查范围并重试</button>')
  const retry=()=>task(()=>prepareProjectMap(opening,selection))
  $('retryMap').onclick=retry
  $('atlasRoute').onclick=retry
}

async function generateProjectMap(proposal,opening,selection){
  routeNotice('正在连接 Codex，准备分析项目…',
    '<span id="mapElapsed">已等待 0 秒</span><button class="line" id="cancelMap">取消生成</button>')
  $('atlasRoute').onclick=()=>notice('学习路线正在生成，完成后会自动打开。')
  const cancel=$('cancelMap'),elapsed=$('mapElapsed'),start=Date.now()
  const timer=setInterval(()=>{
    elapsed.textContent='已等待 '+Math.floor((Date.now()-start)/1000)+' 秒'
  },1000)
  cancel.onclick=async()=>{
    cancel.disabled=true
    cancel.textContent='正在取消…'
    try{await api('cancel_map')}
    catch(e){cancel.disabled=false;cancel.textContent='取消生成';notice(e.message||String(e))}
  }
  try{
    window.mapProgress=state=>{
      if(cancel.disabled)return
      const status=$('mapJob').querySelector('[role=status]')
      status.textContent=state.stage+' · '+state.done+'/'+state.total+' 批次'+(state.active?' · '+state.active:'')
      $('graph').updateAnalysis?.(state)
      if($('analysisText'))$('analysisText').textContent=status.textContent
    }
    const result=await api('map_enhance',{token:proposal.token,approve:true,stream:true,...selection})
    if(result?.cancelled){
      mapRetry(opening,selection,'已取消生成','已保存完成的任务，可重新确认后继续。')
      return
    }
    if(!result?.chapters)throw Error('Codex 未返回可用章节。')
  }catch(e){
    mapRetry(opening,selection,'分析已暂停',e.message||String(e))
    return
  }finally{clearInterval(timer);window.mapProgress=null}
  await showProjectMap(null,null,opening,true)
}

async function prepareProjectMap(opening,selection={model:'gpt-6-luna',effort:'max'}){
  if(!logged){
    routeNotice('连接右上角的 Codex 后，点击学习路线继续。','')
    return
  }
  $('atlasRoute').onclick=()=>task(()=>prepareProjectMap(opening,selection))
  routeNotice('正在检查可预览的源码片段。','')
  try{
    const proposal=await api('map_preview')
    if(!proposal.files.length){
      routeNotice('没有可发送的源码片段。疑似敏感文件和部分配置会自动跳过。','')
      return
    }
    routeNotice('点击「学习路线」确认源码范围并生成。','')
    modal(proposal.resume?'继续未完成的分析？':'确认发送给 Codex',
      '<p>GPT-6-Luna · Max　共 '+proposal.files.length+' 份源码片段</p>'+
      ((proposal.partial||proposal.indexed>proposal.files.length)?'<p>本批索引 '+proposal.indexed+' 份源码，导图仅覆盖以下片段。</p>':'')+
      (proposal.resume?'<p>将复用已完成的分析，仅继续剩余任务。</p>':'')+
      '<p>确认后，Codex 将分批分析下列路径和片段，生成功能架构及学习路线。可能多次使用账号额度，失败任务最多重试两轮。范围变化时重新确认。</p>'+
      proposal.files.map(f=>'<details><summary>'+esc(f.path)+' · '+f.lines.length+' 行'+'</summary><pre class="sourcePeek">'+esc(f.lines.map((line,i)=>(i&&f.numbers[i]!==f.numbers[i-1]+1?'…\n':'')+f.numbers[i]+'  '+line).join('\n'))+'</pre></details>').join(''),
      ()=>task(()=>generateProjectMap(proposal,opening,selection),'正在分析项目…'),proposal.resume?'继续生成':'确认并生成')
  }catch(e){
    mapRetry(opening,selection,'预览失败',e.message||String(e))
  }
}

async function showProjectMap(settings=null,scanned=null,opening=false,forceRoute=false){
  if(!project){
    show('map')
    $('main').innerHTML='<div class="page projectMap"><div class="kicker">LEARN CODE / 项目导图</div><h1>先打开一个项目</h1><p>打开项目后，Codex 会从你确认的源码片段生成学习路线和关键模块说明。</p><button id="mapOpen" class="primary">打开项目</button></div>'
    $('mapOpen').onclick=()=>choose()
    return
  }
  const config=settings||((mapRead?.project===project)?mapRead.config:null)||{scope:'',only:'',offset:0,previous:[]}
  const sources=scanned||await api('sources',{complete:true,scope:config.scope,only:config.only,offset:config.offset,focus:config.focus??file?.name??''})
  const wholeProject=!config.scope&&!config.only&&!config.offset
  const needsPlan=wholeProject&&!sources.atlas.plan
  if(!wholeProject){
    const all=await api('sources',{complete:true})
    const included=new Map(sources.files.map(f=>[f.path,f.sha]))
    const matching=new Set(all.files.filter(f=>included.get(f.path)===f.sha).map(f=>f.path))
    sources.atlas.partial=(all.atlas.plan?.architecture||[]).map(m=>({...m,
      nodes:m.nodes.filter(n=>matching.has(n.path)).map(n=>n.target&&!matching.has(n.target.path)?{...n,target:null}:n)
    })).filter(m=>m.nodes.length)
  }
  const data=await api('project_map',{scope:config.scope})
  mapRead={project,config:{...config,focus:config.focus??file?.name??''}}
  const selectScope=next=>navigate(()=>showProjectMap(next))
  const coverageDialog=()=>{
    const c=sources.coverage, at=mapRead.config
    const details=[
      ...sources.report,
      '项目结构会列出当前目录中可读取的文件；代码导图只解析支持的源码，不运行项目。',
      c.only?'单文件分析：'+c.only:c.scope?'当前目录：'+c.scope:'当前范围：整个项目',
      ...sources.files.filter(f=>f.parseFailed).map(f=>f.path+' 无法解析，请检查语法或 Python 版本。已跳过该文件的入口。'),
      '本批纳入 '+c.included+' 份源码。当前范围共有 '+c.candidateCount+' 份候选；'+(c.end?'本批检查第 '+(c.offset+1)+'–'+c.end+' 份。':'该范围没有可纳入的候选。'),
      c.oversize?'另有 '+c.oversize+' 份源码超过单文件 300 KB 限制，未计入候选。':'',
      c.excluded?'已避开 '+c.excluded+' 份凭据命名、压缩脚本或声明文件。':'',
      c.protected||c.unreadable?'本批另外跳过 '+c.protected+' 份疑含敏感信息的文件及 '+c.unreadable+' 份不可读文件。':'',
      c.more?'当前批次容量已到。可继续下一批，或缩小到相关子目录。分属不同批次的函数不会自动连线。':'',
      c.scanLimited?'这里列出了前 2500 个文件。可直接输入更深的子目录，继续分析。':'',
      '能读到文件，不等于能还原所有分支。解析不了的语法、动态调用和未展开路径会留出提示。'
    ].filter(Boolean)
    const choices=c.folders.map(n=>'<option value="'+esc(n)+'"></option>').join('')
    modal('导图分析范围',details.map(t=>'<p>'+esc(t)+'</p>').join('')+
      '<label for="scopePath">子目录（留空回到整个项目）</label><input id="scopePath" type="text" list="scopeOptions" value="'+esc(c.scope)+'" placeholder="例如 src/components" spellcheck="false"><datalist id="scopeOptions">'+choices+'</datalist>'+
      '<div class="row scopeActions">'+(c.offset?'<button id="scopePrev">上一批</button>':'')+(c.more?'<button id="scopeNext">下一批</button>':'')+(c.only?'<button id="scopeClear">回到目录分析</button>':'')+'</div>',
      ()=>selectScope({scope:$('scopePath').value.trim(),only:'',offset:0,previous:[]}), '分析此目录')
    const step=next=>{$('modal').close();selectScope(next)}
    if($('scopePrev'))$('scopePrev').onclick=()=>step({...at,offset:at.previous.at(-1)||0,previous:at.previous.slice(0,-1)})
    if($('scopeNext'))$('scopeNext').onclick=()=>step({...at,offset:c.end,previous:at.previous.concat(c.offset)})
    if($('scopeClear'))$('scopeClear').onclick=()=>step({...at,only:'',offset:0,previous:[]})
  }
  show('map')
  $('main').innerHTML='<div id="mapPair"><section id="mapSource" aria-label="对照源码" hidden>'+
    '<div class="row sourceHead"><b id="sourceName"></b><span class="grow"></span><button id="sourceAnalyse" title="只分析这一份源码" hidden>分析此文件</button><button id="sourceEdit" title="在工作台编辑">去编辑 ↗</button><button id="sourceClose" aria-label="关闭对照源码">×</button></div>'+
    '<div id="mapLines" tabindex="0"></div><div class="sourceFoot"><span id="sourcePos"></span><span>只读</span></div></section>'+
    '<div id="mapGrip" role="separator" aria-label="调整源码与导图宽度" aria-orientation="vertical" aria-valuemin="25" aria-valuemax="65" aria-valuenow="38" tabindex="0" hidden></div>'+
    '<section id="graph" aria-label="项目导图"></section></div>'
  $('chat').innerHTML='<section id="mapCoach"><h3></h3><p></p></section>'
  $('mapCoach').insertAdjacentHTML('beforeend','<p id="mapStepTip"></p>')
  drawGraph(sources,data,{opening,forceRoute,needsPlan,openCoverage:coverageDialog,
    whole:()=>navigate(()=>showProjectMap({scope:'',only:'',offset:0,previous:[],focus:''},null,false,true)),
    only:name=>selectScope({...mapRead.config,only:name,offset:0,previous:[]})})
  $('reloadMap').onclick=()=>navigate(()=>showProjectMap())
  if(needsPlan){
    $('atlasRoute').onclick=()=>task(()=>prepareProjectMap(opening))
    if(forceRoute)mapRetry(opening,undefined,'源码已变化','请重新核对发送范围。')
    else await prepareProjectMap(opening)
  }
}
function projectReview(result,question){
  show('projectReview')
  const editRows=result.edits.map((v,i)=>'<button class="record" data-project-edit="'+i+'" '+(v.applied?'disabled':'')+'>'+icon('book')+'<div><span>'+esc(v.source.name)+'</span><small>'+(v.applied?'已应用 · 可在学习记录查看':'查看改动并决定是否应用')+'</small></div></button>').join('')
  $('main').innerHTML='<div class="page projectMap"><div class="kicker">LEARN CODE / 项目级修改建议</div><h1>检查本次建议</h1><p>'+esc(result.answer)+'</p><p class="muted">'+(editRows?'每份文件单独确认，未确认的文件不会改变。':'没有返回需要应用的文件。')+'</p><div>'+editRows+'</div><details class="mapGroup"><summary>本次提交给 Codex 的文件 · '+result.files.length+'</summary><ul>'+result.files.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul></details></div>'
  $('main').querySelectorAll('[data-project-edit]').forEach(b=>b.onclick=()=>task(async()=>{
    const v=result.edits[+b.dataset.projectEdit]
    const tab=openFiles.get(v.source.name)
    if(tab&&tab.draft!==tab.saved.text)throw Error('该文件有未保存的手动编辑。请先保存，再重新生成项目建议。')
    await preview(v.revised,'Codex 项目建议',result.answer,v.notes,v.source.text,question,v.source,
      ()=>projectReview(result,question),()=>{v.applied=true;projectReview(result,question)})
  }))
  intro('逐个核对文件','点开文件看差异。建议没有执行过测试。已经应用的文件可在「学习记录」复习。',[])
}

function send(){
  if(busy||(page==='history'&&mode!=='propose')||page==='preview')return
  const question=$('prompt').value.trim()
  if(!question){$('prompt').focus();notice('先输入一句问题或修改需求。');return}
  if(!logged){notice('请先从右上角连接 Codex。');return}
  const active=activeCodeEditor(),e=active?.e,tab=active?.tab,full=e?.value||''
  const selection={model:$('modelChoice').value,effort:$('effortChoice').value}
  const scope=['map','projectReview','home'].includes(page)||(mode==='propose'&&
    (page==='history'||page==='lesson'||(page==='edit'&&(!e||e.selectionStart===e.selectionEnd))))
  if(project&&scope){
    $('modelMenu').open=false
    const focus=recordFocus||mapFocus||tab?.saved?.name||''
    return task(()=>confirmFiles(question,selection,mode==='propose',focus),'正在本地筛选源码…')
  }
  if(scope){notice('请先打开项目。');return}
  let lo=0,hi=0,snippet=''
  if(page==='edit'){
    if(!e||!tab){notice('请先点进要处理的文件。');return}
    lo=e.selectionStart;hi=e.selectionEnd
    if(lo===hi){notice('请先在 '+base(tab.saved.name)+' 里选中要发送的几行代码。');return}
    snippet=full.slice(lo,hi)
    if(mode==='propose'&&tab.draft!==tab.saved.text){notice('请先预览并保存这份文件的手动修改，再让 Codex 改代码。');return}
  }
  if(page==='lesson'){
    const b=steps[step]?.block
    if(b)snippet=document.querySelector('.selectedRow span')?.textContent||[...b.before.map(r=>'- '+r.text),...b.after.map(r=>'+ '+r.text)].join('\n')
  }
  if(!snippet.trim()||snippet.length>12000){notice('请选一段 1 至 12000 字符的代码。');return}
  $('modelMenu').open=false
  const scopeAtSend=hintScope
  const writing=page==='edit'&&mode==='propose',wasGrid=gridOpen,wasSide=codexSide
  task(async()=>{
    const reply=await api(writing?'propose':'ask',{snippet,question,id:lesson?.id||0,...selection})
    finishQuestion(question,reply,scopeAtSend)
    userMsg(question)
    if(!writing){answer(reply);return}
    const revised=reply.revised.replaceAll('\r\n','\n')
    if(revised===snippet){$('chat').insertAdjacentHTML('beforeend','<p>'+esc(reply.answer)+'</p>');return}
    const restore=()=>{
      if(file)editor(openFiles.get(file.name)?.draft??file.text)
      if(wasGrid)toggleGrid(true)
      codexSide=wasSide;updateContext()
    }
    await preview(full.slice(0,lo)+revised+full.slice(hi),'Codex',reply.answer,reply.notes,full,question,tab.saved,restore)
  },'正在等 Codex…')
}
async function account(action='account'){
  const r=await api(action)
  logged=r.ready&&!r.disconnected
  $('account').textContent=logged?'● ChatGPT 已登录 ▾':r.disconnected?'连接 Codex ▾':'登录 ChatGPT ▾'
  return r
}
let accountDetails=null
function quotaRow(name,d){
  if(!d)return '<div class="quotaRow"><div class="quotaLabel"><b>'+name+'</b><small>暂不可用</small></div></div>'
  const remaining=Math.floor(d.remaining*10)/10
  const reset=d.resets_at?new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(d.resets_at*1000)):''
  return '<div class="quotaRow"><div class="quotaLabel"><b>'+name+'</b><strong>剩余 '+remaining+'%</strong></div><progress max="100" value="'+remaining+'" aria-label="'+name+'剩余比例"></progress><small>'+(reset?'重置 '+esc(reset):'重置时间未返回')+'</small></div>'
}
function accountLabel(body,loading=false){
  const plan=body?.plan?'<small> · '+esc(body.plan.toUpperCase())+'</small>':''
  return '<p class="accountEmail">'+esc(body?.email||(loading?'正在读取账号…':logged?'账号邮箱暂不可用':'未连接 Codex'))+plan+'</p>'
}
function showAccount(body,loading=false){
  $('accountDetails').innerHTML=accountLabel(body,loading)
}
function showQuota(body,loading=false){
  $('quotaDetails').innerHTML=accountLabel(body,loading)+
    quotaRow('5 小时额度',body?.limits?.['300'])+quotaRow('每周额度',body?.limits?.['10080'])+
    '<small>'+(loading?'正在读取 Codex 额度…':body?'重置时间为本机时间':'未读取到额度，可关闭后重试。')+'</small>'
}
function quotaInline(body){
  const mini=d=>d?Math.floor(d.remaining)+'%':'—'
  const a=mini(body?.limits?.['300']),b=mini(body?.limits?.['10080'])
  const chip=$('quotaChip')
  $('quota5').textContent='5h '+a
  $('quotaWeek').textContent='周 '+b
  chip.title='上：5 小时剩余 '+a+'；下：每周剩余 '+b+'。点击查看重置时间。'
  chip.setAttribute('aria-label','5 小时剩余 '+a+'；每周剩余 '+b+'；查看额度')
}
async function readAccountDetails(){
  accountDetails=await api('account_details')
  quotaInline(accountDetails)
  if($('accountSheet').open)showAccount(accountDetails)
  if($('quotaSheet').open)showQuota(accountDetails)
}
function quotaMenu(){
  if(busy)return
  $('quotaSheet').showModal()
  if(!logged){showQuota(null);return}
  showQuota(accountDetails,!accountDetails)
  task(async()=>{
    try{await readAccountDetails()}
    catch(e){if($('quotaSheet').open)showQuota(null)}
  },'读取 Codex 额度…')
}
function accountMenu(){
  if(busy)return
  if(logged){
    $('accountSheet').showModal()
    showAccount(accountDetails,!accountDetails)
    if(!accountDetails)task(async()=>{try{await readAccountDetails()}catch(e){if($('accountSheet').open)showAccount(null)}},'读取 Codex 账号…')
    return
  }
  modal('连接 Codex','<p>如果这台 Mac 已经登录 Codex，将使用现有会话；否则会在浏览器打开官方登录页。</p><p>连接本身不会发送代码。</p>',()=>task(async()=>{
    const r=await account('login')
    if(r.ready)await readAccountDetails().catch(()=>{})
    notice(r.ready?'Codex 已连接。':'未完成登录，可以再试。')
    if(logged&&project&&page==='map'&&(!$('graph')||$('mapJob')))await showProjectMap()
  },'正在连接 Codex…'),'连接 Codex')
}
document.addEventListener('click',e=>{const route=e.composedPath();if(!route.includes($('modelMenu')))$('modelMenu').open=false})
$('modelMenu').addEventListener('keydown',e=>{
  if(e.key==='Escape'){$('modelMenu').open=false;$('modelSummary').focus()}
})
$('account').onclick=accountMenu
$('quotaChip').onclick=quotaMenu
$('closeAccount').onclick=()=>$('accountSheet').close()
$('closeQuota').onclick=()=>$('quotaSheet').close()
$('accountSheet').onclose=()=>$('accountDetails').replaceChildren()
$('quotaSheet').onclose=()=>$('quotaDetails').replaceChildren()
let cancelRequested=false
$('cancelLogin').onclick=async()=>{
  cancelRequested=true
  $('cancelLogin').disabled=true
  $('status').textContent='正在取消登录…'
  try{await api('cancel_login')}
  catch(e){notice('未能取消，请关闭这个窗口再打开。')}
}
$('switchAccount').onclick=()=>{
  if(busy)return
  $('accountSheet').close()
  modal('切换 Codex 账号？','<p>将在浏览器打开 OpenAI 官方登录页，请在那里选另一个账号。成功后，这台 Mac 上共用这份 Codex 登录的工具也可能切换；不会先退出当前账号。</p>',()=>task(async()=>{
    cancelRequested=false
    $('cancelLogin').hidden=false;$('cancelLogin').disabled=false
    let result
    try{result=await api('switch_account')}
    catch(e){if(!cancelRequested)throw e}
    finally{$('cancelLogin').hidden=true;$('cancelLogin').disabled=false}
    if(cancelRequested||result?.cancelled){notice('已取消登录，未主动退出原账号。');return}
    await account()
    if(logged)await readAccountDetails().catch(()=>{quotaInline(null)})
    else quotaInline(null)
    notice(result.switched?'登录已完成，已重新读取账号和额度。':'未确认切换成功，请核对当前账号。')
  },'请在浏览器选择账号…'),'打开浏览器')
}
$('disconnectAccount').onclick=()=>{
  $('accountSheet').close()
  modal('退出 Codex 账号？','<p>只断开 Learn Code 里的 Codex 账号，不会关闭软件，也不会退出其他应用或删除学习记录。</p>',()=>task(async()=>{
    await account('disconnect');accountDetails=null;quotaInline(null)
    notice('已退出 Learn Code 的 Codex 连接。')
  },'正在退出…'),'退出账号')
}
$('openRight').onclick=()=>{const name=contextName;hideTabMenu();if(name)navigate(()=>addPane(name))}
$('closeSplit').onclick=()=>{rightTabs.clear();leftCopies.clear();rightName=null;drawTabs();renderSplit()}
document.addEventListener('click',e=>{if(!e.composedPath().includes($('tabContext')))hideTabMenu()})
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideTabMenu()})
setupSplitGrip()
$('mergePanes').onclick=()=>navigate(()=>mergePanes())
setupPaneDrop()
$('modify').onclick=beginChange
$('explain').onclick=()=>setMode('ask')
$('send').onclick=send
$('takeHint').onclick=takeHint
$('prompt').oninput=refreshHint
$('prompt').addEventListener('compositionstart',()=>{composing=true;refreshHint()})
$('prompt').addEventListener('compositionend',()=>{composing=false;refreshHint()})
$('prompt').onkeydown=e=>{
  if(e.isComposing||composing||e.keyCode===229)return
  if(e.metaKey&&e.key==='Enter'){e.preventDefault();send();return}
  if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||$('takeHint').hidden)return
  if(e.key==='Tab'){e.preventDefault();takeHint()}
  if(e.key==='Escape'){e.preventDefault();dismissed=true;refreshHint()}
}
$('open').onclick=choose
$('history').onclick=$('viewAll').onclick=()=>navigate(historyPage)
$('projectMap').onclick=()=>navigate(showProjectMap)
$('home').onclick=()=>navigate(()=>file?edit(file.name):home())
$('refresh').onclick=()=>task(async()=>{project=await api('scan');drawTree()})
drawTree();home();configureSidebar('sidebarResize','--sidebar-width',170,420,1);configureSidebar('codexResize','--codex-width',225,520,-1)
task(async()=>{
  await refresh()
  await configureModels()
  $('account').textContent='连接 Codex'
  await account()
  if(logged)await readAccountDetails().catch(()=>{})
},'正在启动…').finally(()=>{
  document.body.classList.replace('starting','startup-ready')
  $('workspace').setAttribute('aria-busy','false')
  for(const id of ['open','openHere','chooseLeft'])if($(id))$(id).disabled=false
})
