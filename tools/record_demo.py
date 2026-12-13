"""Rebuild the offline playback for the four reviewed, standalone Kotlin example files.
Run explicitly during development. Not invoked by the app or its build process.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IDE = Path('/Applications/IntelliJ IDEA.app/Contents')
KOTLIN = IDE/'plugins/Kotlin/kotlinc'
FILES = ['RouteTest.kt','Router.kt','Config.kt','FakeServer.kt']

# Each probe is placed in a disposable copy, retaining original source coordinates.
PROBES = {
    'RouteTest.kt': {
        2: ('setup', 'plan.joinToString()'),
        8: ('route','"match"'), 10: ('caught','e.code'),
        12: ('check','result'), 13: ('verify','server.calls'), 14: ('output','"${server.calls} => $result"'),
        18: ('start','1'), 23: ('end','5')
    },
    'Router.kt': {
        5: ('config','purpose'), 6: ('choices','models'), 8: ('request','model'),
        10: ('failure','e.code'), 11: ('decision','canSwitch && index != models.lastIndex'),
        12: ('stop','e.code')
    },
    'Config.kt': {3: ('lookup','purpose')},
    'FakeServer.kt': {9: ('expect','"$model=$code"'),15: ('response','"$model=$code"'),17: ('raise','code')}
}

def instrument(name,text):
    lines=[]
    def log(line,event,value):
        return 'System.err.println("SC|%s|%s|%s|" + (%s))'%(name,line,event,value)
    for n,row in enumerate(text.splitlines(),1):
        if n in PROBES.get(name,{}):
            lines.append(log(17 if name=='RouteTest.kt' and n==18 else n,*PROBES[name][n]))
        if name=='RouteTest.kt' and 18<=n<=22:
            lines.append(log(n,'call',n-17))
        if name=='FakeServer.kt' and n==16:
            row=row.replace('return "OK"','{ '+log(n,'ok','"OK"')+'; return "OK" }')
        if name=='Router.kt' and n==8:
            row=row.replace('return server.send(model)','return server.send(model).also { '+log(n,'return','it')+' }')
        lines.append(row)
        if name=='RouteTest.kt' and 18<=n<=22:
            lines.append(log(n,'resume',n-17))
    return '\n'.join(lines)+'\n'

def capture(src,folder,tracing):
    paths=[]
    for name,code in src.items():
        path=folder/name
        path.write_text(instrument(name,code) if tracing else code)
        paths.append(str(path))
    out=folder/('traced' if tracing else 'unmodified')
    jdk=IDE/'jbr/Contents/Home'
    env=dict(os.environ,JAVA_HOME=str(jdk))
    subprocess.run(['/bin/bash',str(KOTLIN/'bin/kotlinc'),*paths,'-d',str(out)],env=env,check=True,timeout=60)
    result=subprocess.run([str(jdk/'bin/java'),'-cp',str(out)+':'+str(KOTLIN/'lib/kotlin-stdlib.jar'),'RouteTestKt'],
                          cwd=folder,capture_output=True,text=True,env=env,timeout=10,check=True)
    return result.stdout.splitlines(),result.stderr.splitlines()

if __name__=='__main__':
    source={n:(ROOT/'example'/n).read_text() for n in FILES}
    with tempfile.TemporaryDirectory() as td:
        plain,_=capture(source,Path(td),False)
        results,log=capture(source,Path(td),True)
    assert results==plain==['[A, B] => OK','[A] => OK','[A, B] => OK','[A, B] => STOP 503','[A] => STOP 401']
    events=[]
    for record in log:
        if record.startswith('SC|'):
            _,name,line,event,value=record.split('|',4)
            events.append([name,int(line),event,value])
    assert [row[3] for row in events if row[2]=='output']==results
    assert events[0][2]=='start' and events[-1][2]=='end'
    data=dict(hashes={n:hashlib.sha256(s.encode()).hexdigest() for n,s in source.items()},events=events)
    (ROOT/'desktop/demo-run.json').write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
    print(len(events),'events. Baseline and traced stdout match:',results)
