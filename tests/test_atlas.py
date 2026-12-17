"""Read-only indexing and consent checks with a disposable workspace and no network."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import desk


def respond(v,schema,course):
    fields=schema['properties']
    if 'order' in fields:
        return dict(summary='已核对',goal='学习',order=list(range(len(v['chapters']))))
    if 'groups' in fields:
        return dict(summary='范围',groups=[dict(title='模块',paths=[x['path'] for x in v['files']])])
    if 'modules' in fields:
        nodes=[]
        for f in v['files']:
            i,t=next((i,t) for i,t in f['rows'] if t.strip())
            nodes.append(dict(path=f['path'],line=i,anchor=t.strip()[:40],title='开始',detail='输入',call=''))
        return dict(summary='架构',modules=[dict(title='主线',nodes=nodes)])
    return course


class AtlasTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()/'new-project'
        self.root.mkdir()
        home=patch.object(desk,'HOME',self.root.parent/'cache')
        home.start()
        self.addCleanup(home.stop)

    def call(self,action='sources',**opts):
        return desk.run(dict(root=str(self.root),action=action,complete=True,**opts))

    def write(self,name,code):
        (self.root/name).write_text(code)

    def test_deep_project_preview(self):
        filler='# unrelated implementation detail\n'*250
        self.write('launcher.py','from worker import calculate\n'+filler+
                   'if __name__ == "__main__":\n    print(calculate(3))\n')
        self.write('worker.py','from rules import adjust\n'+filler+
                   'def calculate(x):\n    return adjust(x)\n')
        self.write('rules.py',filler+'def adjust(x):\n    return x*2\n')
        self.write('private.py','print(42)')
        self.write('hidden.py',filler+'password="redacted"')
        for i in range(30):self.write(f'a{i}.py',filler+'x=0')
        proposal=self.call('map_preview')
        files=proposal['files']
        self.assertEqual([f['path'] for f in files[:3]],['launcher.py','worker.py','rules.py'])
        self.assertEqual(len(files),24)
        self.assertFalse({'private.py','hidden.py'} & {f['path'] for f in files})
        self.assertLessEqual(sum(len(x)+1 for f in files for x in f['lines']),48000)
        for f in files:
            lines=(self.root/f['path']).read_text().splitlines()
            self.assertEqual([lines[n-1] for n in f['numbers']],f['lines'])
            self.assertLessEqual(len(f['lines']),140)
            self.assertLessEqual(sum(len(x)+1 for x in f['lines']),4800)
        self.assertIn(252,files[0]['numbers'])
        self.assertIn(252,files[1]['numbers'])
        self.assertIn(251,files[2]['numbers'])
        self.assertNotIn(100,files[0]['numbers'])
        def step(line,anchor):
            return dict(path='launcher.py',line=line,anchor=anchor,title='入口',why='读入口',
                        explain='查找调用',transition='检查返回值',question='输出？',
                        answer='6',distractor='4',hint='看计算',reason='乘以二')
        steps=[step(252,'__main__'),step(100,'unrelated')]
        plan=dict(summary='测试',goal='读调用',chapters=[dict(title='第一章',goal='输入输出',steps=steps)])
        def reply(prompt,v,schema,*args,**kw):
            if 'chapters' in schema['properties'] and 'launcher.py' not in [x['path'] for x in v['files']]:
                f=v['files'][0]
                rows=[dict(step(i,t.strip()[:40]),path=f['path']) for i,t in f['rows'] if t.strip()][:2]
                return dict(summary='测试',goal='测试',chapters=[dict(title='其他',goal='其他文件',steps=rows)])
            return respond(v,schema,plan)
        with patch.object(desk.coach,'invoke',side_effect=reply):
            with self.assertRaises(ValueError):
                self.call('map_enhance',token=proposal['token'],approve=True)
            steps[1]=step(253,'calculate')
            self.call('map_enhance',token=proposal['token'],approve=True)
            self.assertEqual(self.call()['atlas']['plan']['chapters'][0]['steps'][1]['line'],253)

    def test_independent(self):
        self.write('a.py','v=input()\nif v:\n print(v)\n')
        self.write('b.py','data=pd.read_csv(path)\nclean=data.dropna()\nclean.to_excel(dest)\n')
        self.write('c.py','for x in [1,2]:\n print(x)\n')
        self.write('d.py','import pathlib\npathlib.Path("never").touch()\n')
        r=self.call()
        self.assertEqual(len(r['files']),4)
        self.assertFalse(any(r['atlas']['deps'].values()))
        self.assertFalse((self.root/'never').exists())
        self.assertTrue(all(f['meta']['script'] for f in r['files']))
        self.assertEqual(r['files'][1]['meta']['topic'],'数据清洗')
        self.assertEqual(r['files'][1]['meta']['values'][0],dict(name='data',start=1,end=2))

    def test_cache_and_identity(self):
        self.write('a.py','from b import evaluate\nprint(evaluate())')
        self.write('b.py','def evaluate(): return 1')
        self.write('z.py','print("hello")')
        first=self.call()
        self.assertEqual(first['coverage']['hits'],0)
        self.assertEqual(first['atlas']['deps']['a.py'],['b.py'])
        second=self.call()
        self.assertTrue(second['atlas']['cached'])
        self.assertEqual(second['coverage']['hits'],3)
        self.write('b.py','def evaluate(): return 2')
        third=self.call()
        self.assertEqual(third['coverage']['hits'],2)
        self.assertNotEqual(first['files'][0]['version'],third['files'][0]['version'])
        self.assertEqual(first['files'][2]['version'],third['files'][2]['version'])
        (self.root/'b.py').unlink()
        self.write('c.py','def evaluate(): return 3')
        self.assertEqual(self.call()['atlas']['deps']['a.py'],[])
        self.assertEqual(self.call()['coverage']['hits'],3)

    def test_project_course(self):
        self.write('main.py','term=input()\nprint(term)\n')
        self.write('config.py','db="not shared"')
        self.write('auth.py','message="private"')
        self.write('other.py','token="abc"')
        self.write('invalid.py','if broken(:')
        def lesson(line,anchor):
            return dict(path='main.py',line=line,anchor=anchor,title='读取变量',why='找到输入',
                        explain='读入 term',transition='看输出',question='哪个变量？',
                        answer='term',distractor='msg',hint='看赋值',reason='输入存入 term')
        def request():
            return self.call('map_preview')
        def enhance(**kw):
            return self.call('map_enhance',**kw)
        with patch.object(desk.coach,'invoke') as invoke:
            proposal=request()
            self.assertEqual([x['path'] for x in proposal['files']],['main.py'])
            with self.assertRaises(ValueError):enhance(token=proposal['token'])
            with self.assertRaises(ValueError):enhance(auto=True)
            self.write('main.py','term=input()\nprint(term)\n# modified')
            with self.assertRaises(ValueError):enhance(token=proposal['token'],approve=True)
            invoke.assert_not_called()
            token=request()['token']
            steps=[lesson(1,'term'),lesson(2,'print')]
            response=dict(summary='项目',goal='理解变量',chapters=[dict(title='第一章',goal='输入输出',steps=steps)])
            invoke.side_effect=lambda p,v,schema,*a,**k:respond(v,schema,response)
            for changes in [dict(path='auth.py'),dict(line=5),dict(anchor='other'),dict(line=1,anchor='term'),
                            dict(line=True),dict(answer='msg'),dict(why='password')]:
                steps[1]={**lesson(2,'print'),**changes}
                with self.assertRaises(ValueError):enhance(token=token,approve=True)
                self.assertIsNone(self.call()['atlas']['plan'])
            steps[1]=lesson(2,'print')
            result=enhance(token=token,approve=True)
            self.assertEqual(result['chapters'],1)
            sent=invoke.call_args.args[1]['files'][0]
            preview=request()['files'][0]
            self.assertEqual(sent,dict(path=preview['path'],rows=list(zip(preview['numbers'],preview['lines']))))
            self.assertEqual(self.call()['atlas']['plan']['chapters'][0]['steps'][1]['line'],2)
            invoke.reset_mock()
            self.assertEqual(enhance(token=token,approve=True)['chapters'],1)
            invoke.assert_not_called()
            self.write('other.py','print(42)')
            self.write('main.py','term=input()\nprint(term)\n# changed')
            self.assertIsNone(self.call()['atlas']['plan'])
            with self.assertRaises(ValueError):enhance(auto=True)
            with self.assertRaises(ValueError):enhance(token=token,approve=True)
            invoke.assert_not_called()

    def test_vocab(self):
        for ext in ['java','kt','js','ts','cpp','c','cs','rs','go','swift','php','sql']:
            self.write('f.'+ext,'SELECT * FROM items WHERE id=1' if ext=='sql' else 'if (v) { print(v); }')
        files=self.call()['files']
        self.assertEqual(len(files),12)
        self.assertTrue(all(f['meta']['points'] for f in files))

    def test_auto_batch(self):
        for i in range(265):self.write(str(i)+'.py','print('+str(i)+')')
        self.assertEqual(len(self.call()['files']),265)
        self.write('bad.py','if invalid(:')
        self.assertTrue(self.call()['files'][-1]['parseFailed'])


if __name__=='__main__':unittest.main()
