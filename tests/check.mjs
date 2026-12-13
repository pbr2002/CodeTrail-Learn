import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const read=f=>readFileSync(f,'utf8')
const {indexProject,readTour,buildWalk}=vm.runInNewContext(
  read('src/analysis.js')+'\n'+read('src/walk.js')+'\n;({indexProject,readTour,buildWalk})')
const files=['RouteTest.kt','Router.kt','Config.kt','FakeServer.kt'].map(path=>({path,text:read('example/'+path)}))
const symbols=indexProject(files)
assert.equal(symbols.length,7)
const ask=symbols.find(s=>s.name==='askModel')
assert.equal(ask.incoming[0].line,8)
assert.equal(ask.calls.map(x=>x.name).join(','),'modelsFor,send')
const expected=[['OK',2],['OK',1],['OK',2],['STOP 503',2],['STOP 401',1]]
let count=0
for(const [i,[result,calls]] of expected.entries()){
  const w=buildWalk(i)
  assert.equal(w.at(-1).vars.result,result)
  assert.equal(w.at(-1).calls,calls)
  for(const d of w){
    count++
    assert.ok(files[d.f].lines[d.line-1].trim())
    if(d.phase<2)assert.equal(d.calls,0)
    if(d.quiz)assert.ok(d.quiz[1][d.quiz[2]])
  }
}
for(const [path,text] of [
  ['a.py','def start():\n    run()\n    # run()\n    print("run()")\ndef run():\n    pass'],
  ['b.java','public void start(){ run(); }\nvoid run() {}'],
  ['c.js','function start(){run()} // run()\nconst run=()=>0'],
  ['d.ts','const start = (): void => run()\nfunction run(): void {}'],
  ['e.kt','fun start() { /* run() */ run() }\nfun run() = 1']
]){
  const syms=indexProject([{path,text}])
  assert.equal(syms.length,2,path)
  assert.equal(syms[1].incoming.length,1,path)
}
const dupe=indexProject([{path:'test.kt',text:'fun start() = foo()\nfun foo() = 1\nfun foo(i: Int) = i'}])
assert.equal(dupe[0].calls[0].targets.length,2)
assert.equal(dupe[1].incoming.length,0)
assert.equal(readTour('[{"file":"Router.kt","line":1,"note":"step"}]',files)[0].f,1)
for(const value of ['null','[]','[null]','[{"file":"Router.kt","line":999,"note":"x"}]'])assert.throws(()=>readTour(value,files))
console.log('OK: 5 paths, '+count+' snapshots, 5 source languages, ambiguous calls, tour validation')

const kt=indexProject([{path:'Check.kt',text:'fun `one small step`() {\n    move()\n}\nfun move() = 1'}])
assert.equal(kt.length,2)
assert.equal(kt[1].incoming[0].line,2)

const cards=vm.runInNewContext(read('src/intro.js')+';introCards')
assert.equal(cards.length,3)
for(const card of cards){
  assert.ok(files[card.file].lines[card.line-1].includes(card.focus))
  assert.ok(card.options[card.answer])
}
assert.ok(buildWalk(0).some(s=>s.f===3 && s.line===17))
console.log('OK: 3 introductory questions and handoff to timeout lesson')
