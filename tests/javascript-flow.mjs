import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const files=['desktop/vendor/acorn.js','desktop/javascript-flow.js','desktop/controlflow.js']
const {javascriptFlow,controlGraph}=vm.runInNewContext(files.map(f=>readFileSync(f,'utf8')).join('\n')+'\n;({javascriptFlow,controlGraph})')
const code=[
  'import {start as begin} from "./app.js";',
  'const reduced = matchMedia("(prefers-reduced-motion)").matches;',
  'if (!reduced) enableMotion();',
  'document.querySelector("#help").addEventListener("click", () => {',
  '  if (canOpen()) open(); else close();',
  '});',
  'try { begin(); } catch (error) { showFallback(error); }'
].join('\n')
const model=javascriptFlow({path:'src/main.js',text:code})
assert.equal(model.imports[0].name,'begin')
assert.equal(model.script.map(x=>x.kind).join(','),'step,if,event,try')
assert.equal(model.events.length,1)
assert.equal(model.events[0].body[0].yes[0].target,'open')
assert.equal(model.events[0].body[0].no[0].target,'close')
const graph=controlGraph(model.script,2,'startup')
assert.ok(graph.nodes.some(n=>n.kind==='event'))
assert.ok(graph.nodes.some(n=>n.kind==='try'))
assert.ok(graph.edges.some(e=>e.label==='异常处理'))
assert.ok(!graph.nodes.some(n=>n.target==='open'))
assert.equal(javascriptFlow({path:'typed.ts',text:code}),null)
assert.equal(javascriptFlow({path:'invalid.js',text:'if (}'}),null)
const thrown=javascriptFlow({path:'throw.js',text:'try { throw boom; } catch { handle(); }'})
assert.ok(controlGraph(thrown.script,1,'startup').edges.some(e=>e.label==='交给 catch'))
const infinite=javascriptFlow({path:'loop.js',text:'for (;;) { tick(); } runAfter();'})
assert.ok(!controlGraph(infinite.script,1,'startup').nodes.some(n=>n.target==='runAfter'))
console.log('OK: JS branches, exceptions, module references and callbacks')
const named=javascriptFlow({path:'start.js',text:'function go(){ if(ready) start() }\nbutton.addEventListener("click", go);\nconst status = ready ? go() : null;'})
assert.equal(named.events[0].body[0].kind,'if')
assert.equal(named.script[0].kind,'event')
assert.equal(named.script[1].kind,'if')
