// Static GUI reading must not invent a path across unrelated actions or branches.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import vm from 'node:vm'

const read=f=>readFileSync(f,'utf8')
const code=read('tests/fixtures/workflow_gui.py')
const files=['src/analysis.js','desktop/journey.js','desktop/branch-links.js','desktop/workflow.js']
const workflow=files.map(read).join('\n')+
  '\nconst s=indexProject(data.files);projectWorkflow(data.files,runEntries(data.files,s))'
const temp=mkdtempSync(join(tmpdir(),'learncode-workflow-'))
function steps(source){
  writeFileSync(join(temp,'main.py'),source)
  const index=execFileSync('/usr/bin/python3',['-B','-c',
    'import desk,json,sys; from pathlib import Path; root=Path(sys.argv[1]); desk.HOME=root/".db";'+
    ' print(json.dumps(desk.run(dict(action="sources",root=str(root),complete=True))))',temp])
  return Array.from(vm.runInNewContext(workflow,{data:JSON.parse(index)}))
}
try{
  assert.deepEqual(steps(code).map(r=>r.title),['点击「Choose input…」','点击「Load records」',
    '「Keep result」后保存','保存后寻找下一项'])
  assert.equal(steps(code.replace('path = self.selected.get()','path = self.other.get()')).length,0)
  const branch=code.replace("            self.book.to_csv('reviewed.csv')\n            candidate = self.find_next_item()",
    "            if ready:\n                self.book.to_csv('reviewed.csv')\n            else:\n                candidate = self.find_next_item()")
  assert.equal(steps(branch).length,2)
  const unrelated=code.replace("self.book.to_csv('reviewed.csv')","self.config.to_csv('reviewed.csv')")
  assert.equal(steps(unrelated).length,2)
  console.log('OK: shared GUI input, ordered save-and-next branch, and no fabricated links.')
}finally{rmSync(temp,{recursive:true,force:true})}
