"""Test local account disconnect without modifying or contacting a real account."""
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import desk

with tempfile.TemporaryDirectory() as td:
    desk.HOME = Path(td) / 'data'
    def call(action, **kwargs):
        return desk.run(dict(action=action, **kwargs))
    with desk.connect() as db:
        key = desk.save(db,'project','Return value','手动修改',desk.diff('main.py','return 1\n','return 2\n',[]))
    state = subprocess.CompletedProcess([], 0, b'Logged in using ChatGPT', b'')
    with patch.object(desk.coach, 'environment', return_value=('/fake/codex', {})), \
         patch.object(desk.subprocess, 'run', return_value=state) as cli, \
         patch.object(desk.coach, 'invoke') as online:
        assert call('account') == dict(ready=True, disconnected=False)
        cli.reset_mock()
        assert call('disconnect') == dict(ready=False, disconnected=True)
        assert call('account') == dict(ready=False, disconnected=True)
        for action in ('ask','propose'):
            try:
                call(action, question='Example', snippet='return 1')
            except ValueError as e:
                assert '已断开' in str(e)
            else:
                raise AssertionError(f'{action} while disconnected')
        assert not cli.called and not online.called
        assert call('load', id=key)['id'] == key
        with patch.object(desk.subprocess,'run',return_value=subprocess.CompletedProcess([],1,b'',b'')):
            assert call('login') == dict(ready=False, disconnected=True)
        assert call('login') == dict(ready=True, disconnected=False)
        assert all(args[0][-2:]==['login','status'] for args,_ in cli.call_args_list)
print('OK: disconnect is local, persists across requests, disables both online actions, preserves history, and reconnects explicitly.')
