"""Offline AppKit quit regression. Uses a hidden test bundle, never the installed app."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]

# Let the real native bridge launch a cancellable process group. No account
# lookup, source selection, Codex executable or real learning database.
HELPER = """
import coach, os, signal, sys, time
from pathlib import Path
base = Path(os.environ['LC_TEST'])
def stop(*args): raise KeyboardInterrupt()
signal.signal(signal.SIGTERM, stop)
code = 'import os,sys,time;print(os.getppid(),os.getpid(),file=open(sys.argv[1],"w"));time.sleep(15)'
try:
    coach.run_map_command([sys.executable, '-c', code, base/'pids'], timeout=12)
except KeyboardInterrupt:
    time.sleep(.35)
    (base/'clean').touch()
    print('{"data":{"cancelled":true}}')
"""

# Simulate only the user's choices, keeping the real close delegate, menu key
# equivalent, subprocess completion and app termination paths.
DRIVER = r'''
let base=URL(fileURLWithPath:ProcessInfo.processInfo.environment["LC_TEST"]!)
var confirmations=0, original:Process?
func mark(_ name:String) {
    try! Data().write(to:base.appendingPathComponent(name))
}
func choose(_ alert:NSAlert)->NSApplication.ModalResponse {
    precondition(alert.buttons.map({$0.title})==["继续等待","取消生成并退出"])
    confirmations+=1
    precondition(confirmations<=2)
    return confirmations==1 ? .alertFirstButtonReturn : .alertSecondButtonReturn
}
func requestExit() {
    if base.lastPathComponent=="window" {mainWindow.window.performClose(nil);return}
    let key=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:.command,timestamp:0,
        windowNumber:mainWindow.window.windowNumber,context:nil,characters:"q",
        charactersIgnoringModifiers:"q",isARepeat:false,keyCode:12)!
    precondition(app.mainMenu!.performKeyEquivalent(with:key))
}
let observer=NotificationCenter.default.addObserver(forName:NSApplication.willTerminateNotification,
    object:app,queue:nil){ _ in
        if mainWindow.mapProcess==nil && FileManager.default.fileExists(atPath:base.appendingPathComponent("clean").path) {
            mark("finished")
        }
    }
let timer=Timer.scheduledTimer(withTimeInterval:0.08,repeats:true){ timer in
    guard FileManager.default.fileExists(atPath:base.appendingPathComponent("pids").path) else {return}
    let p=mainWindow.mapProcess!
    if original==nil {
        original=p
        requestExit()
        precondition(confirmations==1 && p.isRunning && !mainWindow.mapCancelRequested)
    } else {
        timer.invalidate()
        precondition(original===p)
        requestExit()
        precondition(confirmations==2 && mainWindow.mapCancelRequested)
        requestExit() // Repeated close must not bypass cleanup or prompt again.
        DispatchQueue.main.asyncAfter(deadline:.now()+0.05){mark("responsive")}
    }
}
app.run()
'''

with tempfile.TemporaryDirectory() as tmp:
    work=Path(tmp).resolve()
    app=work/'OfflineLearnCode.app'
    contents=app/'Contents'
    resources=contents/'Resources'
    binary=contents/'MacOS/CodeTrail'
    resources.mkdir(parents=True)
    binary.parent.mkdir()
    (contents/'Info.plist').write_bytes(plistlib.dumps(dict(CFBundleExecutable='CodeTrail',
        CFBundleIdentifier='test.learncode.a'+uuid.uuid4().hex,CFBundlePackageType='APPL')))
    shutil.copyfile(ROOT/'coach.py',resources/'coach.py')
    (resources/'desk.py').write_text(HELPER)
    (resources/'desk.html').write_text("<script>window.webkit.messageHandlers.desk.postMessage({action:'map_enhance'})</script>")
    swift=(ROOT/'desktop/main.swift').read_text()
    for before,after in [
        ('window.makeKeyAndOrderFront(nil)','window.orderOut(nil)'),
        ('NSApp.activate(ignoringOtherApps:true)',''),
        ('app.setActivationPolicy(.regular)','app.setActivationPolicy(.accessory)'),
        ('alert.runModal() == .alertSecondButtonReturn','choose(alert) == .alertSecondButtonReturn'),
        ('app.run()',DRIVER)]:
        assert swift.count(before)==1, before
        swift=swift.replace(before,after)
    source=work/'main.swift'
    source.write_text(swift)
    subprocess.run(['/usr/bin/swiftc',source,'-o',binary],check=True)
    subprocess.run(['/usr/bin/codesign','--force','--sign','-',app],check=True)
    for mode in ('window','cmdQ'):
        case=work/mode
        case.mkdir()
        env=dict(os.environ,LC_TEST=str(case),HOME=str(case))
        subprocess.run([binary],env=env,check=True,timeout=18)
        assert (case/'finished').exists() and (case/'responsive').exists()
        for pid in (case/'pids').read_text().split():
            try:os.kill(int(pid),0)
            except ProcessLookupError:continue
            raise AssertionError('test process still running: '+pid)
        print('OK:',mode,'kept one job, waited for cleanup, remained responsive and exited.')
