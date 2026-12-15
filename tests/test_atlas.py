"""Read-only indexing and consent checks with a disposable workspace and no network."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import desk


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
            invoke.return_value=response
            for changes in [dict(path='auth.py'),dict(line=5),dict(anchor='other'),dict(line=1,anchor='term'),
                            dict(line=True),dict(answer='msg'),dict(why='password')]:
                steps[1]={**lesson(2,'print'),**changes}
                with self.assertRaises(ValueError):enhance(token=token,approve=True)
                self.assertIsNone(self.call()['atlas']['plan'])
            steps[1]=lesson(2,'print')
            result=enhance(token=token,approve=True)
            self.assertEqual(result['chapters'],1)
            self.assertEqual(invoke.call_args.args[1]['files'],request()['files'])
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
