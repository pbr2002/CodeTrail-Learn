"""Validate model choices and exact subprocess flags without calling Codex."""
import json, os, sys, tempfile
from pathlib import Path
from unittest.mock import patch
import subprocess
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import coach
with tempfile.TemporaryDirectory() as t, patch.dict(os.environ, {'CODEX_HOME':t}):
    Path(t,'models_cache.json').write_text(json.dumps({'models':[
        dict(slug='test-model', display_name='Test Model',visibility='list',
             supported_reasoning_levels=[dict(effort=e) for e in ['medium','high','persistent']]),
        dict(slug='hidden-model',visibility='hide')
    ]}))
    assert coach.models()==[dict(id='test-model',name='Test Model',efforts=['medium','high','persistent'])]
    for bad in [('hidden-model',''),('test-model','max'),('','low')]:
        try: coach.model_options(*bad)
        except ValueError: pass
        else: raise AssertionError(bad)
    assert coach.model_options('','high')==['-c','model_reasoning_effort="high"']
    def fake(cmd, **kwargs):
        if cmd[-2:]==['login','status']:
            return subprocess.CompletedProcess(cmd,0,b'Logged in using ChatGPT',b'')
        assert cmd[-5:]==['--model','test-model','-c','model_reasoning_effort="high"','-']
        assert cmd[cmd.index('--sandbox')+1]=='read-only'
        Path(cmd[cmd.index('--output-last-message')+1]).write_text('{"answer":"ok"}')
        return subprocess.CompletedProcess(cmd,0,b'',b'')
    with patch.object(coach, 'environment', return_value=('/fake/codex',{})), patch.object(coach.subprocess,'run',side_effect=fake):
        assert coach.invoke('test',{},{} ,'test-model','high')=={'answer':'ok'}
print('OK: filters model list, rejects unsupported effort, passes exact read-only CLI arguments.')
