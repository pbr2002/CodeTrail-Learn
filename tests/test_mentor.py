"""Exercise opt-in handoff, safe embedding and question transport with no real login."""
from pathlib import Path
import json
import os
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import changes
import coach
import mentor

with tempfile.TemporaryDirectory() as tmp:
    base=Path(tmp).resolve()
    root=base/'test space'
    root.mkdir()
    changes.CACHE=base/'cache'
    os.environ['CODEX_HOME']=str(base/'personal')
    home=Path(os.environ['CODEX_HOME'])
    home.mkdir()
    target=home/'hooks.json'
    existing={'hooks':{'Stop':[{'hooks':[{'type':'command','command':'other'}]}]}}
    target.write_text(json.dumps(existing))
    mentor.configure(root,True)
    mentor.configure(root,True)
    assert len(json.loads(target.read_text())['hooks']['Stop'])==2
    mentor.configure(root,False)
    assert json.loads(target.read_text())==existing
    def git(*args):
        changes.git(root,'-c','user.name=Test','-c','user.email=test@example.invalid',*args)
    git('init','-q')
    file=root/'code.kt'
    file.write_text('first\nsecond\n')
    git('add','.')
    git('commit','-qm','base')
    file.write_text('already changed\nsecond\n')
    (root/'earlier.kt').write_text('not part of task')
    def event(name,**kw):
        data=dict(cwd=str(root),session_id='test',turn_id='one',hook_event_name=name)
        return mentor.hook({**data,**kw},root,show=False)
    start='UserPromptSubmit'
    assert not event(start,prompt='unrelated')
    assert not event(start,prompt='CodeTrail: test',cwd=str(base))
    assert not event(start,prompt='CodeTrail: test',agent_id='child')
    assert 'additionalContext' in event(start,prompt='CodeTrail：算总价')['hookSpecificOutput']
    file.write_text('already changed\nthird\n')
    assert not event('Stop',turn_id='two')
    guide='CT|code.kt|2|标题|原先|现在|</script>|想一想？'
    assert not mentor.guides('CT|code.kt|3|invalid')
    assert mentor.guides(guide.replace('|2|','|-2|'))[0]['line']==-2
    assert event('Stop',last_assistant_message='summary\n'+guide)
    page=mentor.latest()
    data=mentor.read_data(page)
    assert len(data['lessons'])==1 and data['lessons'][0]['example']=='</script>'
    assert 'already changed' not in data['patch'] and 'earlier.kt' not in data['patch']
    assert '+third' in data['patch'] and '-second' in data['patch']
    assert r'\u003c/script\u003e' in page.read_text()
    assert not page.stat().st_mode & 0o077
    event(start,prompt='CodeTrail test')
    event('Interrupt')
    assert not list(page.parent.glob('ct-*.json'))
    assert not event('Stop')
    assert not mentor.capture(root,'test','begin')
    assert not mentor.capture(root,'test','finish',show=False)
    fake=base/'codex'
    fake.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
assert 'OPENAI_API_KEY' not in os.environ and 'CODEX_API_KEY' not in os.environ
assert not Path('code.kt').exists()
if sys.argv[1:] == ['login','status']:
    print('Logged in using ChatGPT', file=sys.stderr)
    sys.exit(0)
assert all(x in sys.argv for x in ['--ephemeral','--ignore-user-config','read-only','--disable','hooks','shell_tool','unified_exec','apps'])
assert json.loads(sys.stdin.read().splitlines()[-1])==dict(question='why?',snippet='safe')
output=Path(sys.argv[sys.argv.index('--output-last-message')+1])
output.write_text(json.dumps(dict(answer='ok',steps=['one','two'],example='2',check='?')))
""")
    fake.chmod(0o700)
    with patch.object(coach,'binary',return_value=str(fake)),patch.dict(os.environ,OPENAI_API_KEY='ignore'):
        assert coach.ask(dict(question='why?',snippet='safe',other='ignored'))['answer']=='ok'
        for bad in ['','x'*12001]:
            try:coach.ask(dict(question='why?',snippet=bad))
            except ValueError:pass
            else:raise AssertionError('Invalid input accepted')
print('OK: hook isolation, configuration, interruption, safe reports, simulated Codex transport')
