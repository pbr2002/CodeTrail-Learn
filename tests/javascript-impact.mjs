import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const sources=['desktop/vendor/acorn.js','desktop/javascript-flow.js','desktop/javascript-impact.js']
const js=vm.runInNewContext(sources.map(f=>readFileSync(f,'utf8')).join('\n')+'\n; javascriptImpact')
const row=(path,text)=>({path,text,sha:'sha-for-'+path})
const fromFixtures=names=>names.map(name=>row(name,readFileSync('tests/fixtures/js-impact/'+name,'utf8')))
const report=(rows,path,line,coverage={})=>js.report({rows,candidateCount:rows.length,scanLimited:false,...coverage},path,line)
const lines=items=>Array.from(items,r=>r.site.path+':'+r.site.line)
const fixture=fromFixtures(['a-writer.mjs','b-caller.mjs'])
const writer=report(fixture,'a-writer.mjs',1)
assert.deepEqual(lines(writer.incoming),['b-caller.mjs:3'])
assert.equal(writer.incoming[0].name,'confirmRow')
assert.equal(writer.function.end,5)
assert.equal(writer.function.sha,'sha-for-a-writer.mjs')
assert.equal(writer.branches[0].links[0].line,2)
assert.ok(writer.effects.some(e=>e.action==='文件写入调用'&&e.site.line===3))
assert.ok(writer.effects.some(e=>e.action==='返回'&&e.site.line===2&&e.condition))
const caller=report(fixture,'b-caller.mjs',2)
assert.equal(caller.outgoing[0].target.path,'a-writer.mjs')
assert.ok(caller.effects.some(e=>e.action==='文件写入调用'&&e.via==='writeRow'))
assert.equal(report(fixture,'b-caller.mjs',5).unknown[0].kind,'参数、别名或对象分派')
console.log('PASS 1: named and aliased ES imports, cross-file links, conditions, direct filesystem effects')

const local=row('local.cjs',[
  'const f = x => x + 1;',
  'function ok(x) { return f(x); }',
  'function wrong(f = () => 0) { return f(2); }',
  'function later() {',
  '  f(2);',
  '  var f = () => 42;',
  '}',
  'module.exports = { f, ok };',
].join('\n'))
const localReport=report([local,row('other.cjs',"const lib=require('./local.cjs'); lib.f(0);")],'local.cjs',1)
assert.deepEqual(lines(localReport.incoming),['local.cjs:2'])
assert.equal(localReport.effects[0].what,'x + 1')
assert.equal(report([local],'local.cjs',5).unknown[0].kind,'参数、别名或对象分派')
console.log('PASS 2: CommonJS local lexical calls, hoisting, parameters, no unsupported module inference')

const modules=[
  row('src/api.js','export default function fn(x) { return x; }'),
  row('test/consumer.mjs','import * as api from "../src/api.js";\nexport const use = () => api["default"](1);'),
  row('other/api.js','export default function fn(x) { return x+1; }'),
  row('test/unresolved.mjs','import api from "./api.js";\nexport const wrong = () => api(1);'),
]
assert.deepEqual(lines(report(modules,'src/api.js',1).incoming),['test/consumer.mjs:2'])
assert.equal(report(modules,'other/api.js',1).incoming.length,0)
assert.equal(report(modules,'test/unresolved.mjs',2).outgoing.length,0)
console.log('PASS 3: namespace and default imports, exact local path and no basename fallback')

const rebound=row('mutable.js',[
  'export function first() { return 1; }',
  'export function second() { return 2; }',
  'function change() { first = second; }',
  'const test = () => first();',
].join('\n'))
const test=row('test.js','import {first} from "./mutable.js";\nexport const run = () => first();')
assert.equal(report([rebound,test],'mutable.js',1).incoming.length,0)
assert.match(report([rebound,test],'test.js',2).unknown[0].kind,/可变/)
assert.match(report([rebound],'mutable.js',4).unknown[0].kind,/重新赋值/)
console.log('PASS 4: reassigned exports and local bindings stay unverified')

const mixed=row('mixed.js',[
  'function fun() { return 1; }',
  'function wrapper() {',
  '  { const fun = ()=>2; fun(); }',
  '  try { fun(); } catch (fun) { fun(); }',
  '  function inner() { return fun(); }',
  '  return fun();',
  '}',
].join('\n'))
assert.deepEqual(lines(report([mixed],'mixed.js',1).incoming),['mixed.js:4','mixed.js:5','mixed.js:6'])
assert.deepEqual(lines(report([mixed],'mixed.js',2).outgoing),['mixed.js:3','mixed.js:4','mixed.js:6'])
assert.equal(report([mixed],'mixed.js',2).effects.filter(x=>x.action==='返回').length,3)
console.log('PASS 5: block and catch shadowing, nested ownership, no leakage of nested calls')

const lexical=row('lexical.mjs',[
  'export function func() { return 1; }',
  'function withDefault(q=func()) {',
  '  const func=()=>0;',
  '  return q;',
  '}',
  'function test(key) {',
  '  switch (func()) { case 1: const func=()=>0; func(); break; }',
  '  return other[key]?.(1);',
  '}',
].join('\n'))
assert.deepEqual(lines(report([lexical],'lexical.mjs',1).incoming),['lexical.mjs:2','lexical.mjs:7'])
assert.equal(report([lexical],'lexical.mjs',6).unknown[0].kind,'构造、可选或延迟调用')
console.log('PASS 6: parameter initializers, switch scope and dynamic or optional calls')

const uncertain=row('unknown.js',[
  'function a(){ return 1; } function b(){ return 2; }',
  'function broad(){',
  '  return [1].map(x => x + 1);',
  '}',
].join('\n'))
for(const line of [1,3])assert.equal(js.pick(js.model(uncertain),line),null)
assert.equal(js.pick(js.model(uncertain),2).label,'broad')
assert.equal(js.model(row('bad.mjs','export function (')),null)
assert.equal(js.model(row('types.ts','const n: number = 1;')),null)
console.log('PASS 7: ambiguous lines, anonymous callbacks, syntax errors and TypeScript do not expose wrong actions')

const evaler=row('eval.cjs','function fun(){ return 2; }\nfunction user(text){ eval(text); return fun(); }')
assert.equal(report([evaler],'eval.cjs',1).incoming.length,0)
assert.equal(report([evaler],'eval.cjs',2).unknown.length,2)
const variableAlias=row('alias.js','function real(){ return 5; }\nconst alias=real;\nconst use=()=>alias();')
assert.equal(report([variableAlias],'alias.js',1).incoming.length,0)
assert.equal(report([variableAlias],'alias.js',3).unknown.length,1)
console.log('PASS 8: eval, aliasing and runtime indirection are not reported as certain')

const malicious=row('never-run.mjs','throw new Error("the project must not execute");\nexport function inspect(){ return Math.random(); }')
const safe=report([malicious,row('broken.js','@')],'never-run.mjs',2,{candidateCount:5,scanLimited:true})
assert.equal(safe.candidateCount,5)
assert.equal(safe.parsed,1)
assert.equal(safe.scanLimited,true)
assert.equal(safe.unknown.length,1)
console.log('PASS 9: parse only, preserve honest coverage and never execute source')
