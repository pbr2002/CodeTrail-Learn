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

    def test_times_out(self):
        with self.assertRaises(subprocess.TimeoutExpired):
            coach.run_map_command([sys.executable, "-c", "import time;time.sleep(30)"], timeout=.1)


if __name__ == "__main__":
    unittest.main()
