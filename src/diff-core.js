// Read unified patches as text. Never apply a patch or interpret its source.
const examplePatch = [
  'diff --git a/Order.kt b/Order.kt','--- a/Order.kt','+++ b/Order.kt',
  '@@ -6,2 +6,4 @@ fun placeOrder() {',
  '-    val price = item.price',
  '+    val price = item.price * quantity',
  '     val order = Order(price)',
  '+    if (price <= 0) return',
  '+    save(order)',
  'diff --git a/OrderTest.kt b/OrderTest.kt','--- /dev/null','+++ b/OrderTest.kt',
  '@@ -0,0 +1,3 @@','+fun testTotal() {','+    check(total(3, 2) == 6)','+}'
].join('\n')

function patchPath(raw) {
  let path=raw.split('\t')[0].trimEnd()
  if(path.startsWith('"')){
    try{
      const bytes=[]
      const unquoted=path.slice(1,-1)
      for(const token of unquoted.match(/\\[0-7]{3}|\\.|./gu)||[]){
        if(/^\\[0-7]{3}$/.test(token))bytes.push(parseInt(token.slice(1),8))
        else bytes.push(...new TextEncoder().encode(token.startsWith('\\')?JSON.parse('"'+token+'"'):token))
      }
      path=new TextDecoder().decode(new Uint8Array(bytes))
    }catch{} // Retain the quoted label if the path cannot be decoded.
  }
  return path.replace(/^[ab]\//,'')
}
function parsePatch(raw) {
  if(raw.length>8000000)throw Error('补丁超过 8 MB，请只导出要看的文件。')
  const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/)
  const files=[]
  let f,oldLine,newLine,left=0,right=0,group=null,omitted=0
  function closeGroup(){
    if(!group)return
    const partCount=Math.ceil(Math.max(group.before.length,group.after.length)/32)
    for(let i=0;i<partCount;i++){
      f.blocks.push({before:group.before.slice(i*32,i*32+32),after:group.after.slice(i*32,i*32+32),
        part:i+1,partCount})
    }
    group=null
  }
  for(let i=0;i<lines.length;i++){
    const l=lines[i]
    if(l.length>50000)throw Error('单行过长，请跳过压缩文件或生成文件。')
    if(l.startsWith('\\ '))continue
    if(left||right){
      const sign=l[0]
      if(sign===' '&&left&&right){
        closeGroup();oldLine++;newLine++;left--;right--;continue
      }
      if(sign==='-'&&left||sign==='+'&&right){
        group??={before:[],after:[]}
        if(sign==='-'){group.before.push({n:oldLine++,text:l.slice(1)});left--;f.del++}
        else{group.after.push({n:newLine++,text:l.slice(1)});right--;f.add++}
        if(!left&&!right)closeGroup()
        continue
      }
      throw Error('补丁在第 '+(i+1)+' 行不完整。请保留完整的 @@ 行和每行开头的符号。')
    }
    if(l.startsWith('diff --git ')){f=null;continue}
    if(/^Binary files |^GIT binary patch/.test(l)){omitted++;continue}
    if(l.startsWith('--- ')&&lines[i+1]?.startsWith('+++ ')){
      const prev=patchPath(l.slice(4)),next=patchPath(lines[++i].slice(4))
      f={path:next==='/dev/null'?prev:next,kind:prev==='/dev/null'?'新增':next==='/dev/null'?'删除':'修改',add:0,del:0,blocks:[]}
      files.push(f)
      continue
    }
    const m=l.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if(m){
      if(!f){f={path:'片段',kind:'修改',add:0,del:0,blocks:[]};files.push(f)}
      oldLine=+m[1];left=+(m[2]??1);newLine=+m[3];right=+(m[4]??1)
    }else if(l.startsWith('@@'))throw Error('暂不支持合并冲突格式，请导出普通 unified diff。')
  }
  if(left||right)throw Error('补丁结尾缺少几行，请重新导出完整的 diff。')
  const valid=files.filter(x=>x.blocks.length)
  if(!valid.length)throw Error('没有找到文本改动。请导入带 @@ 行的 Git Diff，或使用本地助手。')
  return {files:valid,omitted}
}

function describeChange(block){
  const prev=block.before.map(r=>r.text).join('\n'),next=block.after.map(r=>r.text).join('\n')
  const n=block.before.length,m=block.after.length
  const header=n&&m?'把原来的 '+n+' 行换成 '+m+' 行':m?'加入 '+m+' 行':'移除 '+n+' 行'
  const guides=[
    [/\brequire\s*\(/,'核对参数限制','require 会检查括号里的条件。不满足时会抛出异常，后面的计算就不会继续。','哪个输入刚好能通过检查？再小一点会怎样？'],
    [/withIndex\(\)|enumerate\(/,'逐个拿出候选项','循环同时拿到位置和对应的值。先代入第一个候选，再看走到下一项需要什么条件。','如果第一项就成功返回，第二项还会被尝试吗？'],
    [/catch\s*\(|\bexcept\b/,'处理失败路径','正常计算中断后，程序可能转入异常处理。找出继续和停止的条件。','哪一种失败会直接结束？'],
    [/\b(?:assert\w*|check|expect\w*|verify)\s*\(/,'增加检查或约定','先把“期望发生什么”和“实际执行什么”分开。检查代码不一定触发业务动作。','这行在安排条件，还是验证结果？'],
    [/\b(?:if|when|switch)\s*[\s(]/,'改变分支判断','选一个使条件成立的输入，再换成不成立的情况，比较下一步。','两条路径会在哪里分开？'],
    [/\b(?:fun|def|function)\s+\w+/,'查看函数入口','先比较函数名和括号里的参数，看看调用者现在需要提供什么。','调用这个函数时，要多传什么值吗？'],
    [/\b(?:val|var|let|const)\s+\w+\s*=/,'计算并保存一个值','先看等号右边怎么算，再看左边把结果取了什么名字。','同样的输入，改前和改后算出的值相同吗？'],
    [/\breturn\b/,'把结果交回调用方','比较返回的表达式。执行到 return 并成功算出结果时，函数就结束了。','调用方现在拿到什么？'],
    [/^\s*(?:import|from)\s/m,'调整引用','这里声明后面可以直接使用的名字。先记下名字，有需要再追到使用处。','哪一行用到了这个名字？']
  ]
  if(prev.includes('item.price')&&next.includes('item.price * quantity'))return ['把单价变成总价','原来直接拿单价，现在还要乘数量。假设单价 3 元、数量 2 件，原来算出 3，现在算出 6。','如果只买一件，能测出这次修改吗？']
  if(n&&m&&prev.replace(/\s/g,'')===next.replace(/\s/g,''))return ['空白字符有变化','去掉空白后文本一致。缩进和字符串中的空格仍可能影响行为。','空格是在字符串内，还是在行首？']
  const hit=guides.find(t=>t[0].test(next||prev))
  if(hit)return [(m?'':'已删除 · ')+hit[1],hit[2],hit[3]]
  return [header,m?'只看右侧新增内容，找一个变动的名字或值。':'这部分被删掉了。先说清楚旧代码曾做什么。','给相同输入，修改前后会有什么不同？']
}
