import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const {routePlanner,routeProgress,resumeStep,readingCase,lessonGuide,recommendedStart,readingCourse}=vm.runInNewContext(readFileSync('desktop/route.js','utf8')+'\n'+readFileSync('desktop/course.js','utf8')+';({routePlanner,routeProgress,resumeStep,readingCase,lessonGuide,recommendedStart,readingCourse})')
const files=['ask.py','report.py','helper.py'].map((path,i)=>({path,sha:'v'+i,meta:{topic:i===1?'数据清洗':'程序控制'}}))
const entries=[0,1].map(f=>({f,script:true,start:1,name:'顶层脚本'}))
const p=(f,line,type,title=type)=>({file:files[f].path,line,type,title})
const model={multiple:true,search:[p(0,1,'输入'),p(0,2,'条件'),p(0,2,'输出'),p(0,3,'输出'),
  p(1,1,'输入','读取 CSV'),p(1,2,'清洗','去重'),p(1,3,'清洗','去重'),p(1,4,'处理','按条件筛选'),p(1,6,'输出','导出 Excel'),
  p(2,4,'异步'),p(2,5,'函数','inspect()')]}
const plan=routePlanner(model,entries,files,{'ask.py':['helper.py'],'helper.py':['ask.py']})
const ask=plan.steps('ask.py',false)
assert.equal(new Set(ask.map(s=>s.key)).size,ask.length)
assert.ok(ask.every(s=>s.file!=='report.py'))
assert.equal(ask.filter(s=>s.line===1).length,1)
assert.ok(plan.steps('ask.py',true).some(s=>s.type==='异步'))
const report=plan.steps('report.py',false)
assert.equal(report.map(s=>s.line).join(','),'1,2,4,6')
const done=routeProgress([JSON.stringify(['ask.py',1,'跟踪输入','v0'])])
assert.ok(done.has(ask[0].key))
assert.equal(resumeStep(ask,done,null).line,2)
assert.equal(resumeStep(ask,done,ask[0].key).line,1)
assert.equal(resumeStep(report,done,report[2].key).line,4)
files[0].sha='edited'
assert.ok(!done.has(plan.steps('ask.py',false)[0].key))
console.log('OK: independent routes, cycles, same-line merging, progress migration and resume')

const lookup={path:'lookup.py',sha:'demo',lines:['rates = {"EUR": 2}', 'name = input()', 'if name in rates:', '    print(rates[name])','else:','    print("missing")'],
  meta:{points:[{line:1,title:'字典',type:'容器'},{line:2,type:'输入'},{line:3,type:'条件'},{line:4,type:'输出'}]},
  flow:{script:[{kind:'step',line:1},{kind:'call',line:2,target:'input'},
    {kind:'if',line:3,title:'name in rates？',yes:[{line:4,target:'print'}],no:[{line:6,target:'print'}]}]}}
const src=[lookup,{path:'a.py',kind:'test',meta:{points:[]}}]
const runs=[{f:0,start:1,script:true},{f:1,start:1,script:true}]
assert.equal(recommendedStart(src,runs,src.map(f=>f.path),{}),'lookup.py')
const sample=routePlanner({search:[{file:lookup.path,...lookup.meta.points[0]}]},runs,src,{}).steps(lookup.path,false)
assert.equal(sample.map(s=>s.line).join(','),'1,2,3,4')
const guide=lessonGuide(sample,new Map([[lookup.path,lookup]]))
assert.match(guide.goal,/EUR/)
assert.match(guide.answer,/第 6 行/)
assert.equal(guide.focus.line,3)
lookup.flow.script[2].no=[]
assert.equal(readingCase(lookup),undefined)
// Reading positions and alternative branches remain grounded in the source.
lookup.flow.script[2].no=[{line:6,target:'print'}]
const byPath=new Map([[lookup.path,lookup]])
const groups=new Map([['程序控制',[{file:lookup.path,line:3,title:'条件判断'}]]])
const course=()=>readingCourse({main:sample,groups,byPath,entries:runs,deps:{}})
const local=course()
assert.equal(local.steps.map(s=>s.line).join(','),'1,2,3,4,6')
assert.equal(local.steps[2].branch.map(s=>s.line).join(','),'4,6')
assert.match(local.steps[2].quiz.yes,/6/)
assert.ok(local.steps.every(s=>s.why&&s.explain&&s.transition&&s.quiz))
const extra=Array.from({length:22},(_,i)=>({file:'other'+i+'.py',line:1,title:'读取 CSV'}))
for(const p of extra)byPath.set(p.file,{path:p.file,sha:p.file,lines:['df=pd.read_csv(path)'],meta:{topic:'数据读取',points:[{line:1,title:'读取 CSV',type:'输入'}]}})
groups.set('数据读取',extra)
const big=course()
assert.equal(big.steps.length,27)
assert.equal(big.chapters.length,2)
assert.equal(new Set(big.steps.map(s=>s.key)).size,27)
assert.match(big.steps[4].transition,/独立练习/)
assert.match(big.steps[5].explain,/df/)
const cycle=readingCourse({main:sample,groups,byPath,entries:runs,deps:{'lookup.py':['other0.py'],'other0.py':['lookup.py']}})
assert.equal(cycle.steps[5].linked,true)
console.log('OK: branching lessons, explanations, source-linked quizzes, cycles and more than ten steps')
