// A short first lesson. Each snippet points to the same code as the full walk.
const introCards=[
  {file:0,line:2,title:'先看这一行，谁排在前面？',focus:'listOf',
   text:'用 AI 找商品时，可以选 A 或 B。listOf 把它们按顺序列出来。',question:'按清单从左往右试，先用哪一个？',options:['模型 A','模型 B'],answer:0,
   help:'先看括号里面，哪个字母写在左边？',why:'A 排在前面，B 留作备用。现在只是列清单，还没有发请求。',action:'下一步，看看怎么准备测试'},
  {file:0,line:4,title:'写下约定，还是已经发出请求？',focus:'expect',
   text:'测试用一个模拟服务代替真实的 AI。expect 是“事先约定”。这行约定，如果稍后有人请求 A，就模拟一次超时。',question:'执行完这一行，请求已经发出去了吗？',options:['已经发了','还没发'],answer:1,
   help:'像写下“电话打不通就改发短信”。写完计划时，你拨号了吗？',why:'这里只写了将来怎么回应。现在的请求次数仍是 0。',action:'下一步，找出真正调用的位置'},
  {file:1,line:8,title:'哪一个词让请求真的发生？',focus:'send',
   text:'现在从测试来到服务函数，只看它尝试 A 的这一行。model 目前代表 A，send 的意思是发送。这里的请求只在本地模拟。',question:'哪个词会让模拟服务收到请求？',options:['return','send'],answer:1,
   help:'return 要先等右边算出结果，才能把它交回去。右边调用的是哪个动作？',why:'send 让请求次数从 0 变成 1。A 超时了，return 没拿到结果。接下来去看看程序会不会试 B。',action:'继续看 A 超时后发生了什么'}
]
let introStep=0
function showIntro(i){
  introStep=i
  const c=introCards[i]
  const file=demo[c.file]
  const html=color(file.lines[c.line-1].trim()).replace(c.focus,'<mark>'+c.focus+'</mark>')
  put('beginner','<div class="starthead"><div class="kicker">新手练习　·　第 '+(i+1)+' 题，共 3 题</div><div class="segments">'+introCards.map((_,n)=>'<span class="'+(n<=i?'filled':'')+'"></span>').join('')+'</div></div>'+
    '<h1>'+c.title+'</h1><p class="lead">只看黄色标出的词，读完解释再点一个答案。</p>'+
    '<section class="panel exercise"><div class="sample"><small>'+file.path+'　·　第 '+c.line+' 行</small><code>'+html+'</code></div>'+
    '<div class="explain"><p>'+c.text+'</p><h2>'+c.question+'</h2><div class="answers">'+c.options.map((o,n)=>'<button data-pick="'+n+'">'+o+'</button>').join('')+'</div>'+
    '<div id="tip" role="status"></div><button class="solid wide" hidden id="advance">'+c.action+' →</button></div></section>'+
    '<div class="row alternatives">'+(i?'<button class="flat" id="introPrev">← 上一步</button>':'<span>已经有想读的代码？</span>')+'<button id="personal">打开自己的代码 →</button></div>')
  $('personal').onclick=picker
  if(i)$('introPrev').onclick=()=>showIntro(i-1)
  for(const b of $('beginner').querySelectorAll('[data-pick]')){
    b.onclick=()=>{
      const ok=+b.dataset.pick===c.answer
      for(const option of b.parentElement.children){
        option.classList.toggle('picked',option===b&&ok)
        option.setAttribute('aria-pressed',String(option===b))
      }
      $('tip').className=ok?'correct':'retry'
      $('tip').textContent=ok?'答对了。'+c.why:'再想一想。'+c.help
      $('advance').hidden=!ok
    }
  }
  $('advance').onclick=()=>{
    if(i+1<introCards.length){showIntro(i+1);$('beginner').querySelector('h1').scrollIntoView({block:'nearest'});return}
    tab=2
    const start=buildWalk(0).findIndex(s=>s.f===3&&s.line===17)
    choose(0,start)
    window.scrollTo(0,0)
  }
}
