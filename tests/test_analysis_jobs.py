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
import desk


class JobTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()/'parcel'
        self.root.mkdir()
        self.calls = []
        self.progress = []
        self.hook = lambda kind,files: None
        self.write('main.py','from price import cost\nprint(cost(3))\n')
        self.write('price.py','def cost(n):\n    return n*9\n')
        self.write('unrelated.py','print(20)\n')
        for p in (patch.object(desk,'HOME',self.root.parent/'db'),
                  patch.object(desk.coach,'invoke',side_effect=self.invoke),patch.object(jobs,'DELAY',0)):
            p.start()
            self.addCleanup(p.stop)

    def write(self,name,text):
        (self.root/name).write_text(text)

    def call(self,action,**values):
        return desk.run(dict(action=action,root=str(self.root),complete=True,**values))

    def generate(self):
        proposal = self.call('map_preview')
        return self.call('map_enhance',approve=True,token=proposal['token'])

    def invoke(self,prompt,data,schema,model,effort,**kw):
        self.assertEqual((model,effort,kw['map_generation']),('gpt-6-luna','max',True))
        files = data['files']
        kind = next(k for k in ('order','groups','modules','chapters') if k in schema['properties'])
        paths = [f['path'] for f in files]
        self.calls.append((kind,paths))
        self.hook(kind,files)
        if kind=='groups':
            return dict(summary='项目',groups=[dict(title=p,paths=[p]) for p in paths])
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
        return dict(summary='课程',goal='计算',chapters=chapters)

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
        self.generate()
        self.calls.clear()
        self.write('price.py','def cost(n):\n    return n*10')
        self.generate()
        for kind,paths in self.calls:
            if kind!='order':
                self.assertEqual(set(paths),{'main.py','price.py'})
        self.assertEqual(self.calls[-1][0],'order')
        self.assertEqual(len(self.call('sources')['atlas']['plan']['chapters']),3)

    def test_stop_after_two_retries_and_pause_login(self):
        for issue,expected in [('返回格式错误',3),('登录失效',1)]:
            self.calls.clear()
            def fail(*args): raise ValueError(issue)
            self.hook = fail
            with self.assertRaisesRegex(ValueError,issue):self.generate()
            self.assertEqual(len(self.calls),expected)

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
