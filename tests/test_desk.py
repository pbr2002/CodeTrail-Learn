"""No real user project, credentials or online service are used."""
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

import desk

with tempfile.TemporaryDirectory() as td:
    base=Path(td).resolve()
    root=base/'project 中文'
    root.mkdir()
    desk.HOME=base/'data'
    desk.changes.CACHE=base/'tmp'
    def run(action,**kw):
        return desk.run(dict(action=action,root=str(root),**kw))
    def denied(action,**kw):
        try:run(action,**kw)
        except ValueError:return
        raise AssertionError('Operation must be rejected')
    with desk.connect() as db:
        db.execute("INSERT INTO preferences VALUES ('map_layout','dual')")
    denied('get_map_layout')
    denied('set_map_layout',layout='dual')
    with desk.connect() as db:
        assert db.execute("SELECT value FROM preferences WHERE key='map_layout'").fetchone()['value']=='dual'
    def git(*args):
        return desk.changes.git(root,'-c','user.name=Test','-c','user.email=test@example.invalid',*args)
    name='样例.kt'
    file=root/name
    file.write_bytes(b'first\r\nbefore\r\n')
    file.chmod(0o755)
    git('init','-q')
    git('add',name)
    git('commit','-qm','base')
    secret=root/'.env'
    secret.write_text('hidden')
    (root/'link.kt').symlink_to(file)
    assert run('scan')['files']==[name]
    for bad in ['.env','link.kt','../sample.kt',str(file)]:
        denied('read',name=bad)
    old=run('read',name=name)
    q=dict(name=name,sha=old['sha'],text='first\nafter\n',lessons=[
        dict(anchor='after',title='Title',old='before',new='after',example='eg',question='why?')])
    assert run('preview',**q)['lessons'][0]['line']==2
    assert run('history')==[] and file.read_bytes().endswith(b'before\r\n')
    key=run('apply',**q)['id']
    assert file.read_bytes()==b'first\r\nafter\r\n' and file.stat().st_mode&0o111
    denied('apply',**q)
    assert len(run('history'))==1
    assert 'before' in run('load',id=key)['patch']
    run('progress',id=key,step=0,done=True)
    assert run('history')[0]['done']==1
    assert 'started' not in run('scan')
    for removed in ('begin','finish','uncommitted','demo'):
        denied(removed)
    with patch.object(desk.coach,'invoke',return_value=dict(answer='ok',steps=['a'],example='b',check='?',revised='foo',notes=[])) as reply:
        denied('ask',question='test',snippet='password = "0123456789"')
        assert not reply.called
        run('ask',question='why?',snippet='hello',id=key)
        assert run('load',id=key)['chat'][0]['body']=='why?'
        assert run('propose',question='replace',snippet='old')['revised']=='foo'
    (root/'main.py').write_text('def main():\n    return 1\n')
    (root/'tests').mkdir()
    (root/'tests'/'test_main.py').write_text('from main import main\n')
    (root/'credentials.json').write_text('{"value":"not-for-model"}')
    (root/'unsafe.py').write_text('password = "0123456789"')
    mapping=run('project_map')
    assert mapping['count']==5 and {g['kind'] for g in mapping['groups']} >= {'entry','test'}
    with patch.object(desk.coach,'invoke',return_value=dict(answer='ok',edits=[
        dict(name='main.py',revised='def main():\n    return 2\n',notes=[])])) as invoke:
        args=dict(question='修改 main.py',exclude=[name])
        scope=run('candidates',**args)
        args.update(workspace=scope['workspace'],selected={r['name']:r['sha'] for r in scope['files']})
        proposal=run('project_propose',**args)
        sent=invoke.call_args.args[1]['files']
        assert {f['name'] for f in sent}=={'main.py','tests/test_main.py'}
        assert proposal['edits'][0]['source']['name']=='main.py'
        assert (root/'main.py').read_text().endswith('return 1\n')
        invoke.return_value['edits'][0]['name']='../private.py'
        denied('project_propose',**args)
    file.unlink()
    assert 'before' in run('load',id=key)['patch']
    assert [record['id'] for record in run('history')]==[key]
print('OK: read boundaries, CRLF and permissions, stale write, preview, history, course chat, external actions removed, lessons independent of source.')
