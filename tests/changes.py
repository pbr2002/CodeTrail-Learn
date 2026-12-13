"""Integration checks in throwaway repositories, without an external remote."""
import json
from pathlib import Path
import os
import subprocess
import sys
import tempfile

TOOL=Path(__file__).resolve().parents[1]/'changes.py'
with tempfile.TemporaryDirectory() as tmp:
    env={**os.environ,'TMPDIR':tmp}
    root=Path(tmp)/'demo space'
    root.mkdir()
    def call(*args):
        return subprocess.check_output(args,cwd=root,env=env,text=True)
    def git(*args):
        return call('git','-c','user.name=Test','-c','user.email=test@example.invalid',*args)
    def act(action):
        return call(sys.executable,str(TOOL),action,'.','--no-open').strip().splitlines()[-1]
    def payload(action):
        page=Path(act(action))
        assert not page.stat().st_mode & 0o077
        html=page.read_text()
        raw=html.split('const embeddedReview=',1)[1].splitlines()[0]
        assert '</script>' not in raw
        return json.loads(raw)
    def write(name,text):
        (root/name).write_text(text)
    git('init','-q')
    write('one.txt','old\nnext\n')
    write('delete.txt','delete me\n')
    write('.gitignore','ignore.txt\n')
    git('add','.')
    git('commit','-qm','initial')
    write('one.txt','before task\nnext\n')
    git('add','one.txt')
    write('new file.txt','new before task\n')
    write('ignore.txt','not part of diff')
    write('.env','EXCLUDED=true')
    write('bad.bin','\x00test')
    state=git('status','--porcelain')
    initial=payload('review')
    assert '+before task' in initial['patch'] and '+new before task' in initial['patch']
    assert 'EXCLUDED' not in initial['patch'] and 'ignore.txt' not in initial['patch']
    assert initial['skipped']==2
    act('start')
    assert git('status','--porcelain')==state
    assert '没有可显示' in act('compare')
    write('one.txt','before task\ninside task\n')
    write('new file.txt','after task\n')
    write('测试.txt','</script>\n')
    (root/'delete.txt').unlink()
    state=git('status','--porcelain')
    patch=payload('compare')['patch']
    assert '+before task' not in patch and '+inside task' in patch
    assert '-new before task' in patch and '+after task' in patch
    assert '-delete me' in patch and '+</script>' in patch
    assert git('status','--porcelain')==state
    git('add','one.txt')
    git('commit','-qm','second')
    assert '+inside task' in payload('last')['patch']
    assert '+inside task' in payload('compare')['patch']
    act('clear')
    assert not list(Path(tmp).rglob('Review.html'))
    assert not list(Path(tmp).rglob('start.json'))
print('OK: staged, new, deleted, ignored, binary, snapshot isolation, commits and cleanup')
