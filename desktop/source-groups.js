// Shared tab placement state for the source work area. File contents, drafts
// and revision guards live in openFiles, not in a view or a group.
function createSourceGroups() {
  let serial=0,focused='main'
  const group=(id)=>({id,tabs:[],active:null,folded:false,sizes:{row:null,column:null},positions:new Map()})
  const groups=[group('main')]
  const get=id=>groups.find(g=>g.id===id)
  function show(id,name) {
    const g=get(id)
    if(!g||!name)return null
    if(!g.tabs.includes(name))g.tabs.push(name)
    g.active=name;g.folded=false;focused=g.id
    return g
  }
  function focus(id){
    const g=get(id)
    if(!g)return null
    focused=id
    return g
  }
  function add(name) {
    if(groups.length>=6)return null
    const g=group('grp-'+(++serial))
    groups.push(g);return show(g.id,name)
  }
  function containing(name) {
    const current=get(focused)
    return current?.tabs.includes(name)?current:
      groups.find(g=>g.active===name)??groups.find(g=>g.tabs.includes(name))??current??groups[0]
  }
  function detach(id,name) {
    const g=get(id),at=g?.tabs.indexOf(name)??-1
    if(at<0)return false
    g.tabs.splice(at,1)
    g.positions.delete(name)
    if(g.active===name)g.active=g.tabs[Math.min(at,g.tabs.length-1)]??null
    return true
  }
  function close(id) {
    const at=groups.findIndex(g=>g.id===id)
    if(at<=0)return null
    const gone=groups[at],target=groups[at-1]
    for(const name of gone.tabs)if(!target.tabs.includes(name)){
      target.tabs.push(name)
      if(gone.positions.has(name))target.positions.set(name,gone.positions.get(name))
    }
    if(!target.active)target.active=gone.active??target.tabs[0]??null
    groups.splice(at,1)
    if(focused===id){focused=target.id;target.folded=false}
    return target
  }
  function place(id,name,from=null,copy=false) {
    const origin=get(from),saved=origin?.positions.get(name)
    const g=show(id,name)
    if(g&&origin&&origin!==g){
      if(saved&&!g.positions.has(name))g.positions.set(name,saved)
      if(!copy){
        detach(from,name)
        if(from!=='main'&&!origin.tabs.length)close(from)
      }
      focused=g.id
    }
    return g
  }
  function forget(name) {
    for(const g of [...groups]){
      detach(g.id,name)
      if(g.id!=='main'&&!g.tabs.length)close(g.id)
    }
  }
  function fold(id) {
    const g=get(id)
    if(!g||(!g.folded&&groups.filter(p=>!p.folded).length===1))return false
    g.folded=!g.folded
    if(g.folded&&focused===id)focused=groups.find(p=>!p.folded).id
    if(!g.folded)focused=id
    return true
  }
  function reset(){
    groups.splice(0,groups.length,group('main'));serial=0;focused='main'
  }
  return {groups,get,show,focus,add,containing,detach,close,place,forget,fold,reset,active:()=>get(focused)??groups[0]}
}
if(typeof module!=='undefined'&&module.exports)module.exports=createSourceGroups
