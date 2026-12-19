import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync, readdirSync } from 'node:fs'
const fixtures='tests/fixtures/ts-impact/'
const js=vm.runInNewContext(['desktop/vendor/acorn.js','desktop/vendor/babel-parser.js',
  'desktop/javascript-flow.js','desktop/javascript-impact.js'].map(f=>readFileSync(f,'utf8')).join('\n')+'\n; javascriptImpact')
const row=(path,text)=>({path,text,sha:'sha-'+path})
const file=name=>row(name,readFileSync(fixtures+name,'utf8'))
const rows=readdirSync(fixtures).map(file)
const run=(path,line,data=rows,paths=data.map(r=>r.path))=>js.report({rows:data,paths,candidateCount:paths.length},path,line)
const list=(edges,at='site')=>Array.from(edges,e=>[e[at].path,e[at].line])
const core=run('a-core.ts',3)
assert.equal(core.language,'TypeScript')
assert.equal(core.parsed,4)
assert.deepEqual(list(core.incoming),[['b-view.tsx',4]])
assert.deepEqual(list(core.incoming,'caller'),[['b-view.tsx',3]])
assert.deepEqual(list(core.outgoing,'target'),[['c-validate.ts',1]])
assert.equal(core.incoming[0].site.sha,'sha-b-view.tsx')
assert.equal(core.function.line,3)
const tsx=run('b-view.tsx',3)
assert.deepEqual(list(tsx.outgoing,'target'),[['a-core.ts',3],['d-chip.tsx',1]])
assert.ok(tsx.outgoing[1].reference)
assert.match(tsx.outgoing[1].kind,/非直接调用/)
assert.ok(tsx.unknown.some(e=>e.name==='props.callback'))
assert.ok(!tsx.effects.some(e=>e.via==='Chip'))
assert.deepEqual(list(run('d-chip.tsx',1).incoming),[['b-view.tsx',6]])
assert.match(run('d-chip.tsx',1).incoming[0].kind,/组件引用/)
console.log('PASS: TS and TSX parsing, named and extensionless imports, .js source substitution, JSX references, cached file hashes')

const ambiguous=run('a-core.ts',3,rows,[...rows.map(r=>r.path),'c-validate.tsx','a-core.js'])
assert.equal(ambiguous.outgoing.length,0)
assert.equal(ambiguous.incoming.length,0)
assert.ok(ambiguous.unknown.some(e=>e.name==='clamp'))
const typedOnly=row('bad.ts',"import type {limit} from './a-core.ts'\nexport function wrong(){return limit({count:6})}")
const alias=row('alias.ts',"import {limit} from '@/a-core'\nexport function wrong(){return limit({count:6})}")
const rebound=row('rebound.ts',"import {limit} from './a-core.ts'\nexport function wrong(limit: ()=>number){return limit()}")
for(const r of [typedOnly,alias,rebound]){
  const evidence=run(r.path,2,[...rows,r])
  assert.equal(evidence.outgoing.length,0)
  assert.equal(evidence.unknown.length,1)
}
const bad=row('bad.tsx','export function broken(){ return <div> }')
assert.equal(js.model(bad),null)
assert.throws(()=>run(bad.path,1,[...rows,bad]),/未能定位唯一/)
const inspect=row('scope.ts',[
  'export function f(n: number): number;',
  'export function f(n: number): number { return n }',
  'export function f2(n: number) { return (f as (n: number)=>number)(n)! }',
  'enum E { A = 2 }',
  'export function f3(n: number) { return E[n]() }',
].join('\n'))
assert.deepEqual(list(run('scope.ts',2,[inspect]).incoming),[['scope.ts',3]])
assert.equal(run('scope.ts',5,[inspect]).outgoing.length,0)
console.log('PASS: ambiguous/omitted candidates, aliases, typed-only imports, shadowing, overloads, wrappers, runtime enums and invalid JSX remain conservative')
const classField=row('class.ts',[
  'function transform(){ return 1 }',
  'export function factory(){',
  '  class A { field: number = transform() }',
  '  return A',
  '}',
].join('\n'))
assert.equal(run('class.ts',1,[classField]).incoming.length,0)
assert.equal(run('class.ts',2,[classField]).outgoing.length,0)
assert.match(run('class.ts',2,[classField]).unknown[0].kind,/延迟调用/)
const limited=js.report({rows,paths:rows.map(r=>r.path),scanLimited:true,candidateCount:rows.length},'a-core.ts',3)
assert.equal(limited.outgoing.length,0)
assert.equal(limited.incoming.length,0)
console.log('PASS: deferred instance fields and incomplete-scan path substitutions never become verified calls')
