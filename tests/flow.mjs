import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const {controlGraph,kotlinFlow}=vm.runInNewContext(readFileSync('desktop/controlflow.js','utf8')+';({controlGraph,kotlinFlow})')
function parse(code){const lines=code.trim().split('\n');return kotlinFlow({lines},{name:'main',start:1,end:lines.length})}
const kotlin=parse(`fun main() {
  val text = "x ( } if return"
  if (text.startsWith("x")) {
    return
  } else if (text.isEmpty()) {
    throw IllegalStateException()
  }
  while (ready()) {
    if (cancelled()) break
    doWork()
  }
  println("done")
}`)
assert.ok(kotlin)
assert.equal(kotlin.body.map(n=>n.kind).join(','),'step,if,loop,call')
assert.ok(kotlin.body[1].title.includes('startsWith("x")'))
assert.equal(kotlin.body[1].no[0].yes[0].kind,'raise')
const g=controlGraph(kotlin.body,1,'main')
const out=(g,n)=>g.edges.filter(e=>e.from===n.id)
const all=k=>g.nodes.filter(n=>n.kind===k)
assert.equal(all('return').flatMap(n=>out(g,n)).length,0)
assert.equal(all('raise').flatMap(n=>out(g,n)).length,0)
assert.ok(out(g,all('break')[0]).some(e=>e.label==='跳出'))
assert.ok(g.edges.some(e=>e.route==='back'))
assert.equal(all('call').at(-1).title,'调用 println()')
const uncertain=parse(`fun main() {
  if (ready()) {
    try { start() } catch (e: Exception) { stop() }
  } else { beep() }
  println("done")
}`)
const u=controlGraph(uncertain.body,1,'main')
assert.ok(u.partial)
assert.equal(u.nodes.at(-1).kind,'opaque')
assert.equal(controlGraph([{kind:'if',title:'?',line:1,yes:[{kind:'return',title:'return',line:2}],no:[{kind:'raise',title:'raise',line:3}]},{kind:'step',title:'unreachable',line:4}],1,'main').nodes.length,4)
console.log('OK: Kotlin parser and structured graph edges')
const delegated=parse('fun main() { val result = choose(9); println(result) }')
assert.equal(delegated.body[0].target,'choose')
