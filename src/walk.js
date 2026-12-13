// Scripted snapshots correspond to the small, runnable Kotlin example.
const cases=[
  ['A 超时，改用 B',[0,200]], ['A 直接成功',[200]],
  ['A 限流，改用 B',[429,200]], ['两个模型都失败',[429,503]], ['身份验证失败',[401]]
]
const responseName={0:'超时',200:'成功',429:'请求过多',503:'服务不可用',401:'身份验证失败'}
function buildWalk(scenario){
  const plan=cases[scenario][1], list=[],log=[]
  const v={models:'—',index:'—',model:'—',code:'—',canSwitch:'—',result:'—'}
  let phase=0,calls=0
  const add=(f,line,title,body,tip,quiz,stack)=>{
    const path=['runCase']
    if(f===1||f===2||f===3)path.push('askModel')
    if(stack)path.push(stack)
    list.push({f,line,title,body,tip,quiz,phase,calls,stack:path,vars:{...v},log:log.slice()})
  }
  log.push('准备候选清单 A、B')
  add(0,2,'先排好尝试顺序','测试准备了 A、B 两个候选模型。把它想成一张写着两个号码的纸条。此时还没拨号。','Config 表示配置。listOf("A", "B") 按顺序把两个名字放在一起。',['先尝试哪一个？',['模型 A','模型 B'],0,'先看清单里的第一项。'])
  add(0,3,'准备一个模拟服务','FakeServer 在本地扮演接收请求的一方。接下来，我们先约定它该怎么回答。','fake 是模拟的，server 是服务端。这个例子不会连接任何网站。')
  for(let i=0;i<plan.length;i++){
    const m='AB'[i],status=responseName[plan[i]]
    log.push('登记 '+m+' → '+status)
    add(0,4+i,'约定 '+m+' 的回应','如果之后有人请求 '+m+'，模拟服务就给出“'+status+'”。这一行只登记约定，还没有发起调用。','expect 是预先约定。plan['+i+'] 取到 '+plan[i]+'。示例用 0 代指超时，真实超时没有 HTTP 状态码。',i===plan.length-1?['登记完毕，已经发出几次请求？',['0 次','1 次','2 次'],0,'登记由 expect 完成，真正尝试要等 send。']:null)
  }
  phase=1
  add(0,8,'从这里进入服务','测试现在调用 askModel。它把清单、模拟服务和用途 match 交给另一个函数，自己等着拿结果。','下一步去 Router.kt 看它怎样选模型。成功会带着结果回来，失败会进入测试的 catch。')
  add(1,5,'按用途找清单','这行先算等号右边。我们暂时去 Config.kt，只看 modelsFor 对 match 返回什么。','purpose 就是用途。返回后仍会回到这一行，完成 models 赋值。')
  add(2,3,'取出配置中的两个名字','用途等于 match，条件成立，返回准备好的 A、B 清单。下一步带它回到 Router.kt。','Kotlin 的 if 可以直接产生一个值。如果用途不同，本示例只会给 A。',null,'modelsFor')
  v.models='[A, B]'
  add(1,5,'把清单交给 models','回到刚才的等号。现在 models 接住了两个候选项，还没有调用其中任何一个。','val 让这个变量不能被重新赋值。拿到候选项不等于已经尝试过它。')
  for(let i=0;i<plan.length;i++){
    const m='AB'[i],code=plan[i],can=[0,429,503].includes(code),stop=!can||i===1
    phase=2
    Object.assign(v,{index:i,model:m,code:'—',canSwitch:'—'})
    add(1,6,'轮到模型 '+m,'下标从 0 开始。现在 index 是 '+i+'，model 是 '+m+'。'+(i?'上一次失败后，循环自动取出下一项。':'先取清单的第一项。'),'Python 对照：for index, model in enumerate(models)。其中 index 代表位置，model 是名字。')
    add(1,8,'先求出 return 后面的值','为了返回结果，必须先运行 server.send('+m+')。我们去 FakeServer.kt 看这次调用能否完成。','先别把 return 读成“已经返回”。右边若抛出异常，就会转到 catch。')
    calls++
    v.code=code
    log.push('尝试 '+m+' → '+responseName[code])
    add(3,14,'记录第 '+calls+' 次尝试','模拟服务取出下一条预先登记的约定，把这次请求的模型 '+m+' 写入 calls。','calls 是已经发生的调用。下一行会检查实际收到的名字是否与预期一致。',null,'send')
    if(code===200){
      add(3,16,'收到成功回应','模拟状态码是 200，send 返回字符串 OK。现在带着它回到 Router.kt。','这只是 send 的返回值。外层的 askModel 还要把它交回测试。',null,'send')
      v.code='—'
      add(1,8,'成功，结束循环','这次右边算出了 OK。askModel 直接返回，不会继续取下一项。','return 结束当前函数。只有发生符合条件的错误，才有可能继续。',['下一步回哪里？',['再试一次','回到测试'],1,'成功后回到调用 askModel 的地方。'])
      v.result='OK'
      break
    }
    add(3,17,'这次没有拿到结果','模拟服务抛出 Failure('+code+')，代表'+responseName[code]+'。下一步回到 Router.kt 找负责接住它的代码。','throw 表示抛出异常。0 是本例内部记号，429、503、401 是 HTTP 状态码。',null,'send')
    phase=3
    add(1,9,'接住这次异常','send 抛出异常，所以刚才的 return 没有完成。catch 用名字 e 保存这次失败。','可以通过 e.code 查看失败类型。此刻还没有决定换模型。')
    v.canSwitch=String(can)
    add(1,10,'这种失败允许切换吗？','本例允许超时、429 和 503。当前是'+responseName[code]+'，所以 canSwitch 为 '+can+'。','can 表示能否，switch 表示切换。这里仅仅判断错误类型，没检查是否还有模型。')
    add(1,11,stop?'这次必须停下':'可以继续下一轮',!can?'身份验证失败不允许切换，即使还有 B 也要停。':i===1?'503 允许切换，但 B 已经是最后一项，没有第三个模型。':'失败类型允许切换，A 后面还有 B。停止条件不成立，循环会进入下一轮。','! 表示取反，|| 表示任一条件为真就停止。两个下标是 0 和 1，所以 lastIndex 是 1。',['下一步会发生什么？',['继续循环','抛出异常'],stop?1:0,'只有允许切换而且还有下一项才能继续。'])
    if(stop){
      add(1,12,'把失败交还给测试','throw e 把异常交给外面调用这个函数的人。本例会在 RouteTest.kt 里接住它。','这里没有再次发送请求。')
      v.result='STOP '+code
      add(0,10,'记录为什么停下','测试把捕获的异常转成 '+v.result+'，方便检查这次停下的原因。','STOP 是教学示例定义的结果文本。')
      break
    }
  }
  phase=4
  log.push('核对返回值 '+v.result)
  add(0,12,'检查结果是否符合预期','得到 '+v.result+'，和这个场景预设的期望相同。最后还要核对请求过程。','即使返回文字正确，也要确认约定的请求真的发生过。')
  log.push('全部约定均已使用')
  add(0,13,'核对调用顺序','本轮依次尝试了 '+(calls===1?'A':'A、B')+'。每次 send 都核对了模型名，现在 verify 确认没有剩下的约定。','可以用“复制续学卡”到 AI 中复述，或换场景，比较出现分歧的第一步。',['本轮共尝试几次？',['1 次','2 次'],calls-1,'只数实际执行过的 send，不数 expect。'])
  return list
}
