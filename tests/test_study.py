"""Offline integration checks. All projects and lesson databases are temporary."""
import sys,tempfile,shutil
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import desk

with tempfile.TemporaryDirectory() as t:
    base=Path(t).resolve()
    root=base/'orders'
    desk.HOME=base/'db'
    shutil.copytree(Path(__file__).resolve().parents[1]/'example',root)
    def call(action,**kw):
        return desk.run(dict(root=str(root),action=action,**kw))
    def fail(action,**kw):
        try:call(action,**kw)
        except ValueError:return
        raise AssertionError(action)
    name='src/pricing/OrderTotal.kt'
    test='tests/pricing/OrderTotalTest.kt'
    args=dict(question='总价如何计算',focus=name)
    with patch.object(desk.coach,'invoke',return_value=dict(answer='ok',steps=['1'],check='?',example='3')) as c:
        info=call('candidates',**args)
        assert not c.called
        assert info['files'][0]['name']==name
        selection=dict(workspace=info['workspace'],selected={name:info['files'][0]['sha']})
        fail('project_ask',**args)
        fail('project_propose',**args)
        assert not c.called
        assert 'follow_up' not in call('project_ask',**args,**selection)
        assert c.call_count==1
        for hint in ('重复'*25+'？', '隐藏\n操作？', 9, '测试\u202e提示？'):
            assert 'follow_up' not in desk.coach.validate_answer(dict(c.return_value,follow_up=hint))
        hint='如果数量是零，total 会返回什么？'
        assert desk.coach.validate_answer(dict(c.return_value,follow_up=hint))['follow_up']==hint
        sent=c.call_args.args[1]['files']
        assert len(sent)==1 and sent[0]['name']==name and 'LineItem' in sent[0]['text']
        c.reset_mock()
        (root/name).write_text(sent[0]['text']+'\n')
        fail('project_ask',**args,**selection)
        assert not c.called
    files=call('sources',focus=name)['files']
    hashes={f['path']:f['sha'] for f in files if f['path'] in (name,test)}
    row=call('read',name=name)
    fail('check_preview',**row,sources=hashes)
    if '--kotlin' in sys.argv:
        assert call('check_preview',**row,sources=hashes,approved=True)['ok']
        bad=dict(row,text=row['text'].replace('quantity >= 1','quantity >= 2'))
        result=call('check_preview',**bad,sources=hashes,approved=True)
        assert not result['ok'] and 'IllegalArgumentException' in result['output'],result
        assert (root/name).read_text()==row['text']
    (root/'prices.py').write_text('def price(x):\n    return x * 2\n')
    (root/'test_prices.py').write_text('import unittest\nfrom prices import price\nclass Test(unittest.TestCase):\n    def test_ok(self): self.assertEqual(price(3),6)\n')
    row=call('read',name='prices.py')
    sources={n:call('read',name=n)['sha'] for n in ['prices.py','test_prices.py']}
    assert call('check_preview',**row,sources=sources,approved=True)['ok']
    row['text']=row['text'].replace('* 2','* 3')
    assert not call('check_preview',**row,sources=sources,approved=True)['ok']
    key=call('apply',**row)['id']
    rec=call('load',id=key)
    assert rec['workspace']==call('scan')['workspace']
    assert rec['resultSha']==call('read',name='prices.py')['sha']
    for correct in (False,True):call('attempt',id=key,topic='边界条件',step=0,correct=correct)
    assert call('insights')==[dict(topic='边界条件',total=2,good=1,review=key,reviewStep=0)]
    print('OK: project scope, stale snapshots, preview tests, history identity and practice')
