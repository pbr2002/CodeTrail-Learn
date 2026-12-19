"""Exercise the cancellable subprocess path without a Codex account or network."""
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import coach


class MapProcessTests(unittest.TestCase):
    def test_passes_input_and_returns_output(self):
        result = coach.run_map_command(
            [sys.executable, "-c", "import sys;sys.stdout.buffer.write(sys.stdin.buffer.read())"],
            input=b"fixture", stdout=subprocess.PIPE, timeout=5,
        )
        self.assertEqual(result.stdout, b"fixture")

    def test_cancel_signal_stops_the_child(self):
        with tempfile.TemporaryDirectory() as tmp:
            pid_file = Path(tmp) / "child"
            main = (
                'import coach,signal,sys\n'
                'def stop(signum,frame): raise KeyboardInterrupt\n'
                'signal.signal(signal.SIGTERM,stop)\n'
                'try:\n'
                ' coach.run_map_command([sys.executable,"-c",'
                '"import os,time,sys;open(sys.argv[1],\'w\').write(str(os.getpid()));time.sleep(30)",'
                ' sys.argv[1]],timeout=10)\n'
                'except KeyboardInterrupt: print("cancelled")\n'
            )
            proc = subprocess.Popen([sys.executable, "-B", "-c", main, str(pid_file)],
                                    cwd=Path(coach.__file__).parent, stdout=subprocess.PIPE, text=True)
            try:
                deadline = time.monotonic() + 5
                while not (pid_file.exists() and pid_file.read_text()) and time.monotonic() < deadline:
                    time.sleep(.02)
                child_pid = int(pid_file.read_text())
                proc.send_signal(signal.SIGTERM)
                self.assertEqual(proc.communicate(timeout=5)[0].strip(), "cancelled")
                with self.assertRaises(ProcessLookupError):
                    os.kill(child_pid, 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.communicate()

    def test_map_timeout_categories_and_privacy(self):
        for event,expect in [('{"type":"turn.started"}','已开始处理'),
                             ('{"type":"error","message":"reconnecting hidden_data"}','重连'),
                             ('{"type":"error","message":"rate limit hidden_data"}','频率'),
                             ('{"type":"turn.failed","error":"usage limit hidden_data"}','额度'),
                             ('{"type":"turn.failed","error":"unauthorized hidden_data"}','登录'),
                             ('invalid hidden_data','开始信号')]:
            err=subprocess.TimeoutExpired('codex',300,output=event.encode())
            self.assertIn(expect,coach.map_timeout(err))
            self.assertNotIn('hidden_data',coach.map_timeout(err))

    def test_map_timeout_recover_only_complete_final_file(self):
        from unittest.mock import patch
        def command(cmd,**kw):
            if 'login' in cmd:return subprocess.CompletedProcess(cmd,0,b'Logged in using ChatGPT',b'')
            self.assertIn('--json',cmd)
            self.assertEqual(kw['timeout'],300)
            Path(cmd[cmd.index('--output-last-message')+1]).write_text(body)
            raise subprocess.TimeoutExpired('codex',300,output=b'{"type":"turn.started"}')
        with patch.object(coach,'environment',return_value=('/fake',{})),patch.object(coach,'run_map_command',side_effect=command):
            body='{"summary":"ok"}'
            self.assertEqual(coach.invoke('test',{}, {},map_generation=True),dict(summary='ok'))
            body='{"summary":"'
            with self.assertRaisesRegex(ValueError,'已开始处理'):coach.invoke('test',{}, {},map_generation=True)

    def test_times_out(self):
        with self.assertRaises(subprocess.TimeoutExpired):
            coach.run_map_command([sys.executable, "-c", "import time;time.sleep(30)"], timeout=.1)

    def test_failed_command_leaves_no_background_child(self):
        # A failed launcher can exit before its worker, with all pipes closed.
        script = ('import subprocess,sys; '
                  'p=subprocess.Popen([sys.executable,"-c","import time;time.sleep(10)"],'
                  'stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); '
                  'print(p.pid); sys.exit(2)')
        run = coach.run_map_command([sys.executable, "-c", script], stdout=subprocess.PIPE, timeout=5)
        self.assertEqual(run.returncode,2)
        child = int(run.stdout)
        try:
            deadline = time.monotonic()+1
            while time.monotonic()<deadline:
                os.kill(child,0)
                time.sleep(.02)
        except ProcessLookupError:
            return
        os.kill(child,signal.SIGKILL)
        self.fail('worker survived its failed launcher')


if __name__ == "__main__":
    unittest.main()
