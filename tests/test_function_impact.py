"""Static function evidence: no Codex, workbook, or project code execution."""
from pathlib import Path
import sys
import tempfile
from unittest import TestCase, main
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import desk

WRITER="""RESULT = "Review status"
REASON = "Reason"
def write_row(sheet, cols, row, outcome):
    result_col = cols[RESULT]
    reason_col = cols[REASON]
    sheet.cell(row=row, column=result_col).value = outcome
    if outcome == 'pass':
        sheet.cell(row=row, column=reason_col).value = None
    else:
        sheet.cell(row=row, column=reason_col).value = outcome

def save(book, target):
    try:
        book.save(target)
    except OSError:
        raise

def next_item():
    return None
"""
REVIEW="""from .writer import write_row as persist, save, next_item
class Flow:
    def accept(self):
        self.finish('pass')

    def finish(self, intent):
        if self.book is None:
            return
        try:
            persist(self.sheet, self.cols, self.row, intent)
            save(self.book, self.target)
            item = next_item()
            if item is None:
                return
            self.display(item)
        except OSError:
            self.status = 'failed'
"""


class FunctionImpactTests(TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)/'project'
        self.root.mkdir()
        (self.root/'pkg').mkdir()
        self.write('pkg/review.py',REVIEW)
        self.write('pkg/writer.py',WRITER)
        for change in [patch.object(desk,'HOME',self.root.parent/'learning-db'),
                       patch.object(desk.coach,'invoke',side_effect=AssertionError('model called')),
                       patch.object(desk.subprocess,'run',side_effect=AssertionError('code executed'))]:
            change.start()
            self.addCleanup(change.stop)

    def write(self,name,text):
        (self.root/name).write_text(text)

    def query(self,name='pkg/review.py',line=6,**opts):
        sha=desk.read(self.root.resolve(),name)['sha']
        return desk.run(dict(action='function_impact',root=str(self.root),name=name,line=line,**{'sha':sha,**opts}))

    def test_javascript_snapshot_is_fresh_limited_and_never_executed(self):
        self.write('index.mjs','export function start(){ return 1; }\n')
        self.write('caller.cjs','throw new Error("must not evaluate the source");\n')
        self.write('typed.ts','export const n: number = 3;\n')
        self.write('settings.js','const password = "do-not-include-this";\n')
        (self.root/'alias.js').symlink_to(self.root/'caller.cjs')
        original=self.query('index.mjs',1)
        expected_sha=desk.read(self.root.resolve(),'index.mjs')['sha']
        self.assertEqual(original['language'],'JavaScript')
        self.assertEqual(original['candidateCount'],4)
        self.assertEqual([r['path'] for r in original['rows']],['index.mjs','caller.cjs','typed.ts'])
        self.assertEqual(original['rows'][0]['sha'],expected_sha)
        self.assertEqual(set(original['rows'][0]),{'sha','path','text'})
        self.write('index.mjs','export function start(){ return 2; }\n')
        with self.assertRaisesRegex(ValueError,'源码已变化'):
            self.query('index.mjs',1,sha=expected_sha)
        with self.assertRaisesRegex(ValueError,'疑含敏感'):
            self.query('settings.js',1)
        self.write('view.tsx','export const View = () => <div />;')
        self.write('types.d.ts','declare const hidden: string;')
        typed=self.query('typed.ts',1)
        self.assertEqual(typed['language'],'TypeScript')
        self.assertIn('view.tsx',typed['paths'])
        self.assertNotIn('types.d.ts',typed['paths'])
        self.assertNotIn('types.d.ts',[r['path'] for r in typed['rows']])
        self.assertNotIn('settings.js',[r['path'] for r in typed['rows']])
        with self.assertRaisesRegex(ValueError,'请选择 Python、JavaScript 或 TypeScript'):
            self.query('types.d.ts',1)

    def test_call_sites_columns_and_exception_order(self):
        before={p:p.read_bytes() for p in self.root.rglob('*.py')}
        r=self.query()
        self.assertEqual(r['function']['name'],'Flow.finish')
        self.assertEqual([(c['name'],c['site']['line']) for c in r['incoming']],[('Flow.accept',4)])
        out={c['name']:c for c in r['outgoing']}
        self.assertEqual(list(out),['write_row','save','next_item'])
        self.assertEqual(out['write_row']['target']['path'],'pkg/writer.py')
        self.assertEqual(out['write_row']['site']['line'],10)
        self.assertEqual(out['write_row']['target']['line'],3)
        writes=[v for v in r['effects'] if v['action']=='赋值单元格']
        self.assertEqual(len(writes),3)
        self.assertIn('Review status',writes[0]['what'])
        self.assertEqual(writes[0]['evidence']['line'],1)
        self.assertIn('None',writes[1]['what'])
        self.assertIn('成立',writes[1]['condition'])
        self.assertIn('不成立',writes[2]['condition'])
        self.assertIn('跳过同一 try',r['branches'][0]['text'])
        self.assertIn('重新抛出',r['branches'][0]['text'])
        self.assertEqual([(v['path'],v['line']) for v in r['branches'][0]['links']],
                         [('pkg/review.py',11),('pkg/review.py',12),('pkg/review.py',16),('pkg/writer.py',16)])
        self.assertEqual(before,{p:p.read_bytes() for p in self.root.rglob('*.py')})

    def test_shadowed_and_ambiguous_imports_are_not_verified(self):
        self.write('pkg/review.py',REVIEW.replace('    def finish(self, intent):','    def finish(self, intent, persist):'))
        self.write('outsider.py','def finish():\n    return 3\n\ndef main():\n    obj.finish()\n')
        r=self.query()
        self.assertNotIn('write_row',[c['name'] for c in r['outgoing']])
        self.assertEqual([c['name'] for c in r['incoming']],['Flow.accept'])
        self.assertIn('persist',[c['name'] for c in r['unknown']])
        self.write('writer.py',WRITER)
        self.write('pkg/review.py',REVIEW.replace('from .writer','from writer'))
        r=self.query()
        self.assertFalse(r['outgoing'])
        self.assertTrue(any(c['kind']=='导入匹配不唯一' for c in r['unknown']))

    def test_dynamic_column_and_swallowed_save_failure_are_not_asserted(self):
        self.write('pkg/writer.py',WRITER.replace('cols[RESULT]','cols[derive_name()]').replace('        raise','        return False'))
        r=self.query()
        self.assertIn('列待核实',[e['what'] for e in r['effects']])
        self.assertIn('是否总会向外抛出，待核实',r['branches'][0]['text'])
        self.assertNotIn('重新抛出',r['branches'][0]['text'])
        self.write('pkg/review.py',REVIEW+'        finally:\n            self.force_next()\n')
        self.assertIn('finally 仍会执行',self.query()['branches'][0]['text'])

    def test_guard_stale_source_and_no_functions_inside_broken_files(self):
        with self.assertRaisesRegex(ValueError,'源码已变化'):self.query(sha='old')
        with self.assertRaisesRegex(ValueError,'请选择 Python 函数'):self.query(line=1)
        self.write('pkg/writer.py','def bad(:\n')
        with self.assertRaisesRegex(ValueError,'AST'):self.query('pkg/writer.py',1)
        r=self.query()
        self.assertEqual(r['parsed'],1)
        self.assertEqual(r['candidateCount'],2)
        self.assertFalse(r['outgoing'])

    def test_impact_index_augments_old_cache_without_claiming_nested_functions(self):
        import json
        self.write('pkg/review.py','def outer():\n    def inner():\n        return 1\n    return inner()\n')
        req=dict(action='sources',root=str(self.root),complete=True)
        original=desk.run(req)
        with desk.atlas.connect(desk.HOME) as cache:
            for uid,body in cache.execute('SELECT id,body FROM units').fetchall():
                metadata=json.loads(body)
                metadata.pop('impactRanges',None)
                cache.execute('UPDATE units SET body=? WHERE id=?',(json.dumps(metadata),uid))
        revised=desk.run(req)
        self.assertEqual(revised['atlas']['revision'],original['atlas']['revision'])
        self.assertEqual(revised['coverage']['hits'],2)
        item=next(f for f in revised['files'] if f['path']=='pkg/review.py')
        self.assertEqual(item['impactRanges'],[dict(line=1,end=4,name='outer'),dict(line=2,end=3,name=None)])
        with self.assertRaisesRegex(ValueError,'嵌套定义'):self.query(line=2)
        self.assertEqual(self.query(line=4)['function']['name'],'outer')


if __name__=='__main__':main()
