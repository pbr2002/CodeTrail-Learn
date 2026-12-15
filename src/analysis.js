// Small offline symbol index. Never execute the selected code.
const allowed = /\.(kt|kts|java|py|js|jsx|ts|tsx|mjs|cjs)$/i
const ignore = /(^|\/)(\.([^/]+)|dist|build|node_modules|venv|vendor|target|out|coverage|__pycache__|generated)(\/|$)|\.min\.|\.d\.ts$/i
function maskCode(text, ext) {
  const strings = ext==='py'
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/g
    : /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\/\/[^\n]*|\/\*[\s\S]*?\*\//g
  return text.replace(strings, part=>ext.startsWith('kt') && part.startsWith('`') ? part : part.replace(/[^\n]/g,' '))
}
const skipNames = new Set('if for while catch switch return when throw new else try with synchronized super this assert check'.split(' '))
function declaration(line, ext) {
  let m
  if(ext==='py') m=line.match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/)
  else if(ext.startsWith('kt')) m=line.match(/^\s*(?:[\w@.]+\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w.<>?]+\.)?(\w+|`[^`]+`)\s*\(/)
  else if(ext==='swift'||ext==='go') m=line.match(/^\s*(?:\w+\s+)*func\s+(?:\([^)]*\)\s*)?(\w+)\s*\(/)
  else if(ext==='rs') m=line.match(/\bfn\s+(\w+)\s*(?:<[^>]+>)?\s*\(/)
  else if(['c','cpp','cc','cxx','cs','h','hpp'].includes(ext)) m=line.match(/^\s*(?!(?:return|throw|new|else|case)\b)(?:[\w.<>:*&]+\s+)+[*&]?(\w+)\s*\(/)
  else if(ext==='java') m=line.match(/^\s*(?!(?:return|throw|new|else|case)\b)(?:[\w.$<>,?[\]]+\s+)+(\w+)\s*\(/)
  else m=line.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)\s*(?:<[^>]*>)?\s*\(/)
    ||line.match(/^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>/)
    ||line.match(/^\s*(?:(?:public|private|static|async|protected|override)\s+)*(\w+)\s*\([^;]*\)\s*(?::[^{]+)?\s*\{/)
  return m && !skipNames.has(m[1]) ? m[1] : null
}
function indexProject(files) {
  const symbols=[], byName=new Map()
  files.forEach((file,f)=>{
    const ext=file.path.split('.').pop().toLowerCase()
    file.lines=file.text.split(/\r?\n/)
    const code=maskCode(file.text,ext).split(/\r?\n/)
    const defs=[]
    code.forEach((line,i)=>{
      const name=declaration(line,ext)
      if(name) defs.push({f,name,start:i+1,indent:line.search(/\S/),calls:[],incoming:[]})
    })
    for(const fn of file.meta?.functions||[]){
      const name=fn.name.split('.').at(-1)
      if(!defs.some(d=>d.start===fn.line&&d.name===name))defs.push({f,name,start:fn.line,indent:0,calls:[],incoming:[]})
    }
    defs.sort((a,b)=>a.start-b.start)
    const stack=[]
    for(let k=defs.length-1;k>=0;k--){
      const d=defs[k]
      while(stack.length && stack.at(-1).indent>d.indent) stack.pop()
      d.end=(stack.at(-1)?.start||code.length+1)-1
      stack.push(d)
    }
    file.defs=defs
    for(const d of defs){
      let braces=0,opened=false
      for(let i=d.start-1;i<d.end;i++){
        const line=code[i]
        if(ext==='py'){
          if(i>=d.start && line.trim() && line.search(/\S/)<=d.indent && !/^\s*\)/.test(line)){d.end=i;break}
        } else {
          for(const c of line){
            if(c==='{'){braces++; opened=true}
            if(c==='}') braces--
          }
          if((opened && braces<=0)||braces<0)d.end=braces<0 ? Math.max(i,d.start):i+1
        }
        for(const match of line.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)){
          const name=match[1]
          if(skipNames.has(name)||(i+1===d.start && name===d.name))continue
          d.calls.push({line:i+1,name})
        }
      }
      d.id=symbols.length
      symbols.push(d)
      if(!byName.has(d.name))byName.set(d.name,[])
      byName.get(d.name).push(d.id)
    }
  })
  for(const d of symbols){
    d.calls=d.calls.filter(c=>byName.has(c.name))
    for(const c of d.calls){
      c.targets=byName.get(c.name)
      if(c.targets.length===1)symbols[c.targets[0]].incoming.push({id:d.id,line:c.line})
    }
  }
  return symbols
}
function readTour(data,files) {
  const t=JSON.parse(data)
  if(!Array.isArray(t)||!t.length||t.length>200)throw Error('导览应为包含 1 到 200 步的 JSON 数组。')
  return t.map((s,i)=>{
    const f=files.findIndex(x=>x.path===s?.file)
    if(f<0||!Number.isInteger(s.line)||s.line<1||s.line>files[f].lines.length||
       typeof s.note!=='string'||!s.note.trim()||s.note.length>3000)
      throw Error('第 '+(i+1)+' 步有误，请核对相对路径、行号和说明。')
    return {f,line:s.line,note:s.note}
  })
}
