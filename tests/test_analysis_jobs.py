"""Use the real scheduler, consent gate and SQLite persistence without sending source."""
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import analysis_jobs as jobs
import analysis_scope as scope
import desk


class JobTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()/'parcel'
        self.root.mkdir()
        self.calls = []
        self.selections = []
        self.progress = []
        self.hook = lambda kind,files: None
        self.write('main.py','from price import cost\nprint(cost(3))\n')
        self.write('price.py','def cost(n):\n    return n*9\n')
        self.write('unrelated.py','print(20)\n')
        for p in (patch.object(desk,'HOME',self.root.parent/'db'),
                  patch.object(desk.coach,'invoke',side_effect=self.invoke),patch.object(jobs,'DELAY',0),
                  patch.object(desk.coach,'models',return_value=[
                      dict(id='gpt-6-luna',name='Luna',efforts=['max']),
                      dict(id='fixture-sol',name='Sol',efforts=['low','high'])]),
                  patch.object(jobs,'fits',return_value=False)):
            p.start()
            self.addCleanup(p.stop)

    def write(self,name,text):
        (self.root/name).write_text(text)

    def call(self,action,**values):
        return desk.run(dict(action=action,root=str(self.root),complete=True,**values))

    def generate(self,model='gpt-6-luna',effort='max',regenerate=False):
        proposal = self.call('map_preview',regenerate=regenerate)
        return self.call('map_enhance',approve=True,token=proposal['token'],
                         model=model,effort=effort,regenerate=regenerate)

    def retry(self,path,proposal=None):
        proposal=proposal or self.call('map_preview',retryFile=path)
        return self.call('map_enhance',retryFile=path,approve=True,token=proposal['token'],
                         **proposal['retrySelection'])

    def invoke(self,prompt,data,schema,model,effort,**kw):
        self.assertTrue(kw['map_generation'])
        self.selections.append((model,effort))
        files = data['files']
        kind = next(k for k in ('order','architecture','modules','chapters') if k in schema['properties'])
        paths = [f['path'] for f in files]
        self.calls.append((kind,paths))
        self.hook(kind,files)
        if kind=='order':
            return dict(summary='复核',goal='计算',order=list(range(len(data['chapters']))))
        nodes, chapters = [], []
        for f in files:
            path = f['path']
            steps = []
            for line,t in f['rows']:
                if not t.strip(): continue
                n = dict(path=path,line=line,anchor=t.strip()[:50],title='位置')
                nodes.append(dict(title=path+str(line),nodes=[dict(n,detail='价格',
                              call='cost' if 'print(cost' in t else 'missing')]))
                steps.append(dict(n,why='输入',explain='计算',question='预测',answer='27',
                                  distractor='20',hint='查看乘法',reason='3乘9'))
            chapters.append(dict(title=path,goal='目标',steps=steps))
        if kind=='modules':
            return dict(summary='功能',modules=nodes)
        course=dict(summary='课程',goal='计算',chapters=chapters)
        if kind=='architecture':
            return dict(architecture=dict(summary='功能',modules=nodes),course=course)
        return course

    def test_timeout_split_resume_and_reopen(self):
        def fail(kind,files):
            if kind=='modules' and len(files)>1:
                raise ValueError('等待超时')
            if kind=='chapters':
                raise ValueError('额度不足')
        self.hook = fail
        with self.assertRaisesRegex(ValueError,'额度'):
            self.generate()
        self.assertTrue(self.call('map_preview')['resume'])
        self.assertEqual(sum(k=='chapters' for k,_ in self.calls),1)
        self.assertFalse(self.call('sources')['atlas']['plan'])
        self.hook = lambda *a: None
        self.calls.clear()
        self.generate()
        self.assertEqual([k for k,_ in self.calls],['chapters'])
        data = self.call('sources')['atlas']['plan']
        nodes = [m['nodes'][0] for m in data['architecture']]
        self.assertEqual([n['target'] for n in nodes if n.get('target')],[dict(path='price.py',line=1)])
        self.assertTrue(all(n.get('uncertain') for n in nodes if n['call']=='missing'))
        self.calls.clear()
        self.generate()
        self.assertFalse(self.calls)

    def test_unreadable_checkpoint_recovers_without_resending_other_parts(self):
        def fail(kind,files):
            if kind=='chapters':raise ValueError('额度不足')
            if len(files)>1:raise ValueError('超时')
        self.hook = fail
        with self.assertRaisesRegex(ValueError,'额度'):
            self.generate()
        with desk.atlas.connect(desk.HOME) as db:
            key = db.execute("SELECT id FROM analysis_parts WHERE body LIKE '%modules%' LIMIT 1").fetchone()[0]
            db.execute("UPDATE analysis_parts SET body='{' WHERE id=?", (key,))
        self.hook = lambda *args: None
        self.calls.clear()
        self.generate()
        self.assertEqual([k for k,_ in self.calls],['modules','chapters'])

    def test_unreadable_position_does_not_block_reopening_saved_plan(self):
        self.generate()
        a = self.call('sources')['atlas']
        with desk.atlas.connect(desk.HOME) as db:
            db.execute("INSERT OR REPLACE INTO positions VALUES (?,?)",(a['bucket'],'{'))
        self.calls.clear()
        reopened = self.call('sources')['atlas']
        self.assertEqual(reopened['plan'],a['plan'])
        self.assertEqual(reopened['saved'],{})
        self.assertFalse(self.calls)

    def test_damaged_index_or_plan_does_not_poison_reopen(self):
        self.generate()
        self.calls.clear()
        a = self.call('sources')['atlas']
        with desk.atlas.connect(desk.HOME) as db:
            db.execute("UPDATE units SET body='{'")
            db.execute("UPDATE snapshots SET graph='null'")
        reopened = self.call('sources')
        self.assertEqual(reopened['atlas']['plan'],a['plan'])
        self.assertEqual(reopened['atlas']['deps'],a['deps'])
        self.assertEqual(self.call('sources')['coverage']['hits'],3)
        with desk.atlas.connect(desk.HOME) as db:
            db.execute("UPDATE study_plans SET body='{'")
        self.assertIsNone(self.call('sources')['atlas']['plan'])
        self.assertFalse(self.calls)
        self.generate()
        self.assertEqual(self.call('sources')['atlas']['plan'],a['plan'])
        self.assertFalse(self.calls)  # Reuse valid parts after consent.

    def test_incomplete_checkpoint_does_not_loop_or_break_resume(self):
        def pause(kind,files):
            if kind=='chapters':raise ValueError('额度不足')
        self.hook=pause
        with self.assertRaisesRegex(ValueError,'额度'):
            self.generate()
        with desk.atlas.connect(desk.HOME) as db:
            db.execute("UPDATE analysis_parts SET body=? WHERE body LIKE '%modules%'",
                       (json.dumps(dict(summary='残缺',modules=[{}])),))
        self.hook=lambda *args:None
        self.calls.clear()
        self.generate()
        self.assertEqual([k for k,_ in self.calls],['modules','chapters'])

    def test_parallel_and_throttle(self):
        for i in range(5):
            self.write(str(i)+'.py','print(2)')
        lock = threading.Lock()
        active, peak, throttled = 0, 0, False
        def check(kind,files):
            nonlocal active, peak, throttled
            with lock:
                active += 1
                peak = max(active,peak)
                fail = kind=='modules' and not throttled
                if fail: throttled = True
                if kind=='chapters': self.assertEqual(active,1)
            time.sleep(.04)
            with lock: active -= 1
            if fail: raise ValueError('频率限制')
        self.hook = check
        self.generate()
        self.assertEqual(peak,2)
        self.assertTrue(throttled)
        self.assertEqual(self.calls[-1][0],'order')

    def test_incremental(self):
        with patch.object(scope,'BATCH_FILES',2):
            self.generate()
            original=self.call('sources')['atlas']
            self.calls.clear()
            self.write('price.py','def cost(n):\n    return n*10')
            old=self.call('sources')['atlas']
            self.assertEqual(old['plan'],original['plan'])
            self.assertEqual(old['snapshot']['revision'],original['revision'])
            self.assertEqual(old['snapshot']['changed'],['price.py'])
            self.assertFalse(self.calls)
            self.generate()
        self.assertIsNone(self.call('sources')['atlas']['snapshot'])
        for kind,paths in self.calls:
            if kind!='order':
                self.assertEqual(set(paths),{'main.py','price.py'})
        self.assertEqual(self.calls[-1][0],'order')
        self.assertEqual(len(self.call('sources')['atlas']['plan']['chapters']),3)

    def test_small_project_uses_one_cold_request_and_no_request_on_reopen(self):
        with patch.object(jobs,'fits',side_effect=scope.fits):
            self.generate()
            saved=self.call('sources')['atlas']['plan']
            self.generate()
        self.assertEqual([kind for kind,_ in self.calls],['architecture'])
        self.assertEqual(saved['files'],3)
        self.assertEqual({s['path'] for ch in saved['chapters'] for s in ch['steps']},
                         {'main.py','price.py','unrelated.py'})

    def test_combined_timeout_falls_back_and_continues_without_repeating_it(self):
        def fail(kind,files):
            if kind=='architecture':raise ValueError('等待超时')
            if kind=='chapters':raise ValueError('额度不足')
        self.hook=fail
        with patch.object(jobs,'fits',side_effect=scope.fits):
            with self.assertRaisesRegex(ValueError,'额度'):
                self.generate()
            self.calls.clear()
            self.hook=lambda *a:None
            self.generate()
        self.assertNotIn('architecture',[kind for kind,_ in self.calls])
        self.assertNotIn('modules',[kind for kind,_ in self.calls])
        self.assertTrue(self.call('sources')['atlas']['plan'])

    def staged_project(self,expr='return 3'):
        for f in self.root.iterdir():f.unlink()
        for group in ('orders','shipping','customer'):
            (self.root/group).mkdir()
            self.write(group+'/main.py','from .worker import value\nprint(value())\n')
            self.write(group+'/worker.py','def value():\n    '+expr+'\n')
        self.write('orders/indirect.py','def consume():\n    from shipping.worker import value\n    return value()\n')

    def test_nested_import_propagates_across_batches_and_reuses_unrelated(self):
        self.staged_project()
        # Stabilize grouping under tests to force the dependency across batch boundaries.
        with patch.object(scope,'BATCH_FILES',2),patch.object(jobs.Analysis,'progress',autospec=True) as progress:
            self.generate()
            self.calls.clear()
            progress.reset_mock()
            self.write('shipping/worker.py','def value():\n    return 9\n')
            self.generate()
        requested={path for kind,paths in self.calls if kind!='order' for path in paths}
        self.assertTrue({'orders/indirect.py','shipping/worker.py','shipping/main.py'}<=requested)
        self.assertTrue(requested.isdisjoint({'customer/main.py','customer/worker.py'}))
        self.assertEqual(self.calls[-1][0],'order')
        self.assertGreaterEqual(progress.call_args.args[0].reused,2)

    def test_dynamic_dependencies_recompute_instead_of_guessing(self):
        self.staged_project()
        self.write('orders/main.py','from importlib import import_module as load\nprint(load("shipping.worker"))\n')
        with patch.object(scope,'BATCH_FILES',2):
            self.generate()
            self.calls.clear()
            self.write('shipping/worker.py','def value():\n    return 9\n')
            self.generate()
        requested={path for kind,paths in self.calls if kind=='modules' for path in paths}
        self.assertEqual(len(requested),7)

    def test_ambiguous_import_rebuilds_unrelated_parts_after_an_edit(self):
        self.staged_project()
        self.write('worker.py','def value():\n    return 42\n')
        self.write('orders/main.py','from worker import value\nprint(value())\n')
        with patch.object(scope,'BATCH_FILES',2):
            self.generate()
            self.calls.clear()
            self.write('shipping/worker.py','def value():\n    return 8\n')
            self.generate()
        requested={path for kind,paths in self.calls if kind=='modules' for path in paths}
        self.assertTrue({'customer/worker.py','customer/main.py'}<=requested)

    def test_source_change_during_combined_response_is_not_saved(self):
        self.hook=lambda *a:self.write('main.py','print(42)')
        with patch.object(jobs,'fits',side_effect=scope.fits):
            with self.assertRaisesRegex(ValueError,'源码已变化'):
                self.generate()
        self.assertEqual([kind for kind,_ in self.calls],['architecture'])
        self.assertIsNone(self.call('sources')['atlas']['plan'])

    def test_explicit_model_and_supported_effort_required_before_sending(self):
        token=self.call('map_preview')['token']
        for opts in ({},{'model':'missing','effort':'max'},{'model':'fixture-sol','effort':'max'},
                     {'model':'fixture-sol','effort':'high','regenerate':True}):
            with self.assertRaises(ValueError):self.call('map_enhance',token=token,approve=True,**opts)
        self.assertFalse(self.calls)
        self.staged_project()
        self.generate('fixture-sol','high')
        self.assertIn('order',[kind for kind,_ in self.calls])
        self.assertEqual(set(self.selections),{('fixture-sol','high')})

    def test_changing_effort_or_model_cannot_resume_another_pairs_parts(self):
        def pause(kind,files):
            if kind=='chapters':raise ValueError('额度不足')
        self.hook=pause
        with self.assertRaisesRegex(ValueError,'额度'):self.generate('fixture-sol','low')
        pending=self.call('map_preview')
        self.assertTrue(pending['resume'])
        self.assertEqual(pending['pending'],dict(model='fixture-sol',effort='low'))
        self.calls.clear()
        self.selections.clear()
        with self.assertRaisesRegex(ValueError,'额度'):self.generate('fixture-sol','high')
        self.assertIn('modules',[k for k,_ in self.calls])
        self.assertEqual(set(self.selections),{('fixture-sol','high')})
        self.calls.clear()
        self.selections.clear()
        self.hook=lambda *a:None
        self.generate()
        self.assertIn('modules',[k for k,_ in self.calls])
        self.assertEqual(set(self.selections),{('gpt-6-luna','max')})

    def test_regenerate_replaces_only_on_success_and_retains_incremental_namespace(self):
        self.staged_project()
        self.generate('fixture-sol','high')
        original=self.call('sources')['atlas']['plan']
        self.calls.clear()
        self.generate('fixture-sol','high',regenerate=True)
        regenerated=self.call('sources')['atlas']['plan']
        self.assertGreater(len(self.calls),4)
        self.assertNotEqual(original['epoch'],regenerated['epoch'])
        self.calls.clear()
        def pause(kind,files):
            if kind=='chapters':raise ValueError('额度不足')
        self.hook=pause
        with self.assertRaisesRegex(ValueError,'额度'):self.generate('fixture-sol','low',regenerate=True)
        self.assertEqual(self.call('sources')['atlas']['plan'],regenerated)
        self.hook=lambda *a:None
        self.calls.clear()
        self.generate('fixture-sol','low',regenerate=True)
        self.assertNotIn('modules',[kind for kind,_ in self.calls])
        completed=self.call('sources')['atlas']['plan']
        self.assertEqual(completed['selection'],dict(model='fixture-sol',effort='low'))
        self.calls.clear()
        self.write('customer/worker.py','def value():\n    return 11\n')
        self.generate('fixture-sol','low')
        changed=self.call('sources')['atlas']['plan']
        self.assertEqual(changed['epoch'],completed['epoch'])
        sent={p for kind,paths in self.calls if kind!='order' for p in paths}
        self.assertEqual(sent,{'customer/main.py','customer/worker.py'})

    def test_automatic_settings_never_resume_unknown_effective_model(self):
        def pause(kind,files):
            if kind=='chapters':raise ValueError('额度不足')
        self.hook=pause
        with self.assertRaisesRegex(ValueError,'额度'):self.generate('','')
        self.assertFalse(self.call('map_preview')['resume'])
        self.calls.clear()
        self.hook=lambda *a:None
        self.generate('','')
        self.assertIn('modules',[k for k,_ in self.calls])

    def test_large_files_split_before_request_and_use_only_approved_rows(self):
        self.staged_project()
        self.write('orders/worker.py','\n'.join("print('例子示范 "+str(i)+"，整行明确输入与输出')"
                                                for i in range(110)))
        calls=[]
        def track(kind,files):
            if kind not in ('modules','chapters'):return
            self.assertTrue(scope.fits(files), (kind,scope.wire_size(files)))
            calls.extend((f['path'],n,value) for f in files for n,value in f['rows'])
        self.hook=track
        preview=self.call('map_preview')
        self.generate()
        allowed={(f['path'],n,s) for f in preview['files'] for n,s in zip(f['numbers'],f['lines'])}
        self.assertEqual(set(calls),allowed)
        self.assertGreater(sum(k=='modules' for k,_ in self.calls),3)

    def test_unrelated_small_directories_do_not_each_trigger_a_request(self):
        files=[dict(path=f'module{i}/logic.py',rows=[(1,'print(1)')]) for i in range(24)]
        groups=scope.batches(files,{})
        self.assertEqual(len(groups),5)
        self.assertTrue(all(scope.fits(batch) for batch,_ in groups))
        self.assertEqual({f['path'] for batch,_ in groups for f in batch},{f['path'] for f in files})

    def test_stop_after_two_retries_and_pause_login(self):
        def fail(*args): raise ValueError('返回格式错误')
        self.hook=fail
        self.assertTrue(self.generate()['partial'])
        self.assertEqual(len(self.calls),3)
        state=self.call('sources')['atlas']
        self.assertIsNone(state['plan'])
        self.assertEqual({f['batchSize'] for f in state['analysisFailures']},{3})
        self.assertEqual({f['reason'] for f in state['analysisFailures']},{'返回未通过校验'})
        self.calls.clear()
        def login(*args): raise ValueError('登录失效')
        self.hook=login
        with self.assertRaisesRegex(ValueError,'登录失效'):self.generate()
        self.assertEqual(len(self.calls),1)

    def test_failed_course_survives_reopen_and_only_failed_file_is_retried(self):
        def timeout(kind,files):
            if kind=='chapters' and files[0]['path']=='unrelated.py':
                raise ValueError('等待 5 分钟仍未收到 Codex 的开始信号，请检查连接和登录状态。')
        self.hook=timeout
        with patch.object(scope,'BATCH_FILES',1):self.assertTrue(self.generate()['partial'])
        before=self.call('sources')['atlas']
        self.assertFalse(before['complete'])
        self.assertEqual(before['analysisFailures'],[dict(path='unrelated.py',stage='course',
            reason='Codex 响应超时',line=1,end=1,batchSize=1)])
        self.assertEqual({c['title'] for c in before['plan']['chapters']},{'main.py','price.py'})
        self.assertEqual(self.calls.count(('chapters',['unrelated.py'])),3)
        self.assertNotIn('order',[k for k,_ in self.calls])
        self.calls.clear()
        path='unrelated.py'
        proposal=self.call('map_preview',retryFile=path)
        self.assertEqual([f['path'] for f in proposal['files']],[path])
        with self.assertRaises(ValueError):self.call('map_preview',retryFile='main.py')
        with self.assertRaises(ValueError):self.call('map_enhance',retryFile=path,token=proposal['token'],
            approve=True,model='fixture-sol',effort='high')
        self.assertEqual(self.calls,[])
        self.assertTrue(self.retry(path,proposal)['retryFailed'])
        self.assertEqual(self.calls,[('chapters',[path])]*3)
        self.assertEqual(self.call('sources')['atlas']['plan'],before['plan'])
        self.calls.clear()
        with self.assertRaisesRegex(ValueError,'内容已变化'):self.retry(path,proposal)
        self.hook=lambda *args:None
        self.retry(path)
        self.assertEqual(self.calls,[('chapters',[path])])
        after=self.call('sources')['atlas']
        self.assertTrue(after['complete'])
        self.assertFalse(after['analysisFailures'])
        self.assertEqual(before['plan']['architecture'],after['plan']['architecture'])
        self.assertEqual([c['title'] for c in after['plan']['chapters']],['main.py','price.py',path])

    def test_retry_failed_design_preserves_original_map_until_replacement_is_ready(self):
        self.generate('fixture-sol','low')
        before=self.call('sources')['atlas']['plan']
        def invalid(kind,files):
            if kind=='modules' and files[0]['path']=='unrelated.py':
                raise ValueError('架构节点未通过原文行号校验。')
        self.hook=invalid
        self.calls.clear()
        with patch.object(scope,'BATCH_FILES',1):
            self.assertTrue(self.generate('fixture-sol','high',regenerate=True)['partial'])
        during=self.call('sources')['atlas']
        self.assertEqual(during['plan'],before)
        self.assertNotIn(('chapters',['unrelated.py']),self.calls)
        self.assertEqual(during['analysisFailures'][0]['stage'],'design')
        self.assertEqual(during['analysisFailures'][0]['reason'],'返回未通过校验')
        self.calls.clear()
        self.selections.clear()
        self.hook=lambda *args:None
        self.retry('unrelated.py')
        self.assertEqual(self.calls,[('modules',['unrelated.py']),('chapters',['unrelated.py'])])
        self.assertEqual(set(self.selections),{('fixture-sol','high')})
        after=self.call('sources')['atlas']
        self.assertFalse(after['analysisFailures'])
        self.assertEqual(after['plan']['selection'],dict(model='fixture-sol',effort='high'))
        self.assertEqual(after['plan']['files'],3)

    def test_source_change_after_file_retry_confirmation_does_not_send(self):
        self.hook=lambda *_:(_ for _ in ()).throw(ValueError('无可校验结果'))
        self.generate()
        path='unrelated.py'
        proposal=self.call('map_preview',retryFile=path)
        self.calls.clear()
        self.write(path,'print(42)')
        with self.assertRaisesRegex(ValueError,'源码如有变化'):self.retry(path,proposal)
        self.assertEqual(self.calls,[])

    def test_small_single_file_generic_failure_is_not_mistaken_for_login(self):
        (self.root/'price.py').unlink()
        (self.root/'unrelated.py').unlink()
        self.write('main.py','print(2)\n')
        def unknown(*_):raise ValueError('Codex 暂未返回回答，请检查网络、登录与 CLI 版本。')
        self.hook=unknown
        with patch.object(jobs,'fits',side_effect=scope.fits):self.assertTrue(self.generate()['partial'])
        self.assertEqual(self.calls,[('architecture',['main.py'])]*3)
        self.assertEqual(self.call('sources')['atlas']['analysisFailures'][0]['reason'],'Codex 未返回结果（原因未确认）')
        self.calls.clear()
        self.hook=lambda *args:None
        self.retry('main.py')
        self.assertEqual(self.calls,[('modules',['main.py']),('chapters',['main.py'])])
        self.assertTrue(self.call('sources')['atlas']['complete'])

    def test_no_send_after_edits(self):
        self.hook = lambda *args:self.write('main.py','print(42)')
        with self.assertRaisesRegex(ValueError,'源码已变化'):self.generate()
        self.assertEqual(len(self.calls),1)
        self.assertFalse(self.call('sources')['atlas']['plan'])

    def test_legacy_and_bad_anchor(self):
        a = self.call('sources')['atlas']
        with desk.atlas.connect(desk.HOME) as db:
            db.execute('INSERT INTO study_plans VALUES (?,?,?)',(a['bucket'],a['revision'],json.dumps({'chapters':[{}]})))
        self.assertIsNone(self.call('sources')['atlas']['plan'])
        with self.assertRaises(ValueError):
            jobs.check_arch(dict(summary='用途',modules=[dict(title='标题',nodes=[
                dict(path='main.py',line=1,anchor='invented')])]),{'main.py':{1:'print(1)'}})

    def test_parallel_cancellation_stops_both_process_groups(self):
        import os
        import signal
        import subprocess
        script = """import coach,sys,signal,os,time
from concurrent.futures import ThreadPoolExecutor, wait
def stop(*args): raise KeyboardInterrupt()
signal.signal(signal.SIGTERM,stop)
pool=ThreadPoolExecutor(2)
def work(n):
    coach.run_map_command([sys.executable,'-c','import sys,os,time; print(os.getpid(),file=open(sys.argv[1],"w"));time.sleep(20)',str(n)],timeout=25)
try:
    wait([pool.submit(work,i) for i in sys.argv[1:]])
except KeyboardInterrupt:
    coach.stop_map_workers()
finally:
    pool.shutdown()
"""
        paths=[self.root/'one',self.root/'two']
        proc=subprocess.Popen([sys.executable,'-B','-c',script,*paths],cwd=Path(jobs.__file__).parent)
        try:
            limit=time.monotonic()+6
            while not all(p.exists() and p.stat().st_size for p in paths) and time.monotonic()<limit:
                time.sleep(.02)
            pids=[int(p.read_text()) for p in paths]
            proc.send_signal(signal.SIGTERM)
            self.assertEqual(proc.wait(timeout=4),0)
            for pid in pids:
                with self.assertRaises(ProcessLookupError):os.kill(pid,0)
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=4)

    def test_single_file_split_and_audit(self):
        (self.root/'unrelated.py').unlink()
        (self.root/'price.py').unlink()
        self.write('main.py',''.join(f'print({n})\n' for n in range(8)))
        def fail(kind,files):
            if kind=='chapters' and len(files[0]['rows'])>4:
                raise ValueError('5 分钟内未收到完整分析。')
        self.hook=fail
        self.generate()
        plan=self.call('sources')['atlas']['plan']
        self.assertEqual([s['line'] for c in plan['chapters'] for s in c['steps']],list(range(1,9)))
        self.assertEqual([k for k,_ in self.calls],['modules','chapters','chapters','chapters','order'])
