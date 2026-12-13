import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import vm from 'node:vm'

const read=f=>readFileSync(f,'utf8')
const {indexProject,runEntries,recordedJourney,sourceJourney}=vm.runInNewContext(
  read('src/analysis.js')+'\n'+read('desktop/journey.js')+'\n;({indexProject,runEntries,recordedJourney,sourceJourney})')
const record=JSON.parse(read('desktop/demo-run.json'))
const files=Object.keys(record.hashes).map(path=>{
  const text=read('example/'+path)
  return {path,text,sha:createHash('sha256').update(text).digest('hex')}
})
const symbols=indexProject(files),main=runEntries(files,symbols)[0]
const trace=recordedJourney(main,files,record)
assert.equal(trace.events.length,101)
assert.equal(trace.cards.length,22)
assert.equal(trace.events[0].code,'fun main() {')
assert.equal(trace.events.at(-1).type,'end')
assert.equal(trace.events.filter(e=>e.type==='resume').length,5)
assert.equal(trace.events.filter(e=>e.output).map(e=>e.output).join('|'),
 '[A, B] => OK|[A] => OK|[A, B] => OK|[A, B] => STOP 503|[A] => STOP 401')
for(const [i,e] of trace.events.entries()){
  assert.ok(e.code.trim()&&e.title&&e.tip)
  assert.ok(trace.cards[e.card].first<=i)
  assert.equal(trace.cards[e.card].round,e.round)
}
assert.equal(recordedJourney(main,files.slice(0,3),record),null)
assert.equal(recordedJourney(main,files.map((f,i)=>i===1?{...f,sha:'changed'}:f),record),null)
assert.equal(sourceJourney(main,files,symbols).events.filter(e=>e.title==='回到 main').length,5)
function walk(sources){
  const project=Object.entries(sources).map(([path,text])=>({path,text}))
  const defs=indexProject(project),entry=runEntries(project,defs)[0]
  return sourceJourney(entry,project,defs)
}
const py=walk({'main.py':'from jobs import run\nif __name__ == "__main__":\n    run()\n    run()',
  'jobs.py':'def run():\n    print("return")'})
assert.equal(py.events[0].line,2)
assert.equal(py.events.filter(e=>e.title==='进入 run').length,2)
assert.equal(py.events.filter(e=>e.title==='回到 __main__').length,2)
assert.equal(py.events.at(-1).file,'main.py')
const js=walk({'index.js':'save(fetchData())\nconsole.log("done")',
  'save.js':'function save(x) { return x }\nfunction fetchData() { return 42 }'})
assert.equal(js.events.filter(e=>e.title.startsWith('调用 ')).map(e=>e.title).join('/'),'调用 fetchData/调用 save')
assert.equal(js.events.filter(e=>e.title==='输出结果').length,1)
const rec=walk({'main.kt':'fun main() {\n  main()\n}'})
assert.ok(rec.events.some(e=>e.tip.includes('递归调用')))
const dup=walk({'main.kt':'fun main() { foo() }','a.kt':'fun foo() {}','b.kt':'fun foo() {}'})
assert.ok(dup.events.some(e=>e.tip.includes('同名定义')))
const huge=walk({'main.py':'print(1)\n'.repeat(500)})
assert.equal(huge.events.at(-1).title,'达到展示上限')
assert.equal(runEntries([],[]).length,0)
assert.equal(runEntries(files,symbols).map(d=>d.name).join(','),'main')
const moduleOnly=[{path:'helpers.kt',text:'fun helper() = 42'}]
assert.equal(runEntries(moduleOnly,indexProject(moduleOnly)).length,0)
const two=[{path:'a.kt',text:'fun main() {}'},{path:'b.kt',text:'fun main() {}'}]
assert.equal(runEntries(two,indexProject(two)).length,2)
const guard=[{path:'main.py',text:'def main():\n    print(1)\nif __name__ == "__main__":\n    main()'}]
assert.equal(runEntries(guard,indexProject(guard)).map(d=>d.name).join(','),'__main__')
console.log('OK: complete playback, stale recordings, nested calls, returns, recursion, ambiguity and limits')
