"""Repeatable 0.5.1/0.5.2 scheduler comparison; no Codex process, account or network."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
SCENARIOS=('small','large','synthetic-timeout')


def wire(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':')).encode()


def create(root,scenario):
    if scenario=='small':
        (root/'main.py').write_text('from worker import value\nprint(value())\n')
        (root/'worker.py').write_text('def value():\n    return 7\n')
        return root/'worker.py'
    width=4 if scenario=='synthetic-timeout' else 3
    modules=('orders','billing','warehouse','reporting')
    for module in modules:
        sub=root/module
        sub.mkdir()
        for i in range(width):
            head=f'from .part{i+1} import value as following\n' if i+1<width else ''
            rows=32 if scenario=='synthetic-timeout' else 8
            body=f'def value():\n    return {i+1}\n'
            comments=''.join(f'# Example line {j:02}: inspect the source input and output values here.\n'
                             for j in range(rows))
            (sub/f'part{i}.py').write_text(head+body+comments)
    return root/modules[0]/f'part{width-1}.py'


def worker(code,scenario):
    sys.path.insert(0,str(code))
    import desk
    import analysis_jobs
    from unittest.mock import patch
    import hashlib
    calls=[]
    progress=[]
    def fake(prompt,data,schema,model,effort,**options):
        assert (model,effort)==('gpt-6-luna','max') and options['map_generation']
        fields=schema['properties']
        kind=next(k for k in ('groups','order','modules','chapters','architecture') if k in fields)
        files=data['files']
        source_bytes=len(wire(files))
        failure=(scenario=='synthetic-timeout' and kind in ('modules','chapters') and source_bytes>6400)
        paths=[f['path'] for f in files]
        calls.append(dict(kind=kind,paths=paths,bytes=len(prompt.encode())+1+len(wire(data)),
                          source=source_bytes,timeout=failure))
        if failure:raise ValueError('Codex 已开始处理，5 分钟内未返回完整分析。')
        if kind=='groups':
            folders={}
            for p in paths:folders.setdefault(str(Path(p).parent),[]).append(p)
            return dict(summary='项目',groups=[dict(title=k,paths=v) for k,v in folders.items()])
        if kind=='order':
            return dict(summary='项目',goal='阅读',order=sorted(range(len(data['chapters'])),
                        key=lambda i:data['chapters'][i][0]))
        modules=[]
        chapters=[]
        for f in files:
            path=f['path']
            rows=[(n,s) for n,s in f['rows'] if s.strip() and not s.lstrip().startswith('#')]
            rows=rows or [(n,s) for n,s in f['rows'] if s.strip()]
            selected=[dict(path=path,line=n,anchor=s.strip()[:48],title='定位源码') for n,s in rows[:2]]
            modules.append(dict(title=path,nodes=[dict(s,detail='检查输入',call='') for s in selected]))
            chapters.append(dict(title=path,goal='读入并判断',steps=[
                dict(s,why='核对来源',explain='观察结果',question='是否返回数值？',
                     answer='是',distractor='否',hint='查看返回',reason='源码有数字') for s in selected]))
        arch=dict(summary='功能',modules=modules)
        course=dict(summary='课程',goal='阅读',chapters=chapters)
        return dict(architecture=arch,course=course) if kind=='architecture' else arch if kind=='modules' else course

    with tempfile.TemporaryDirectory() as d:
        root=Path(d).resolve()/'project'
        root.mkdir()
        changed=create(root,scenario)
        desk.HOME=root.parent/'db'
        def call(action,**kw):
            return desk.run(dict(action=action,root=str(root),complete=True,**kw))
        def measure(label):
            calls.clear()
            progress.clear()
            proposal=call('map_preview')
            call('map_enhance',approve=True,token=proposal['token'],model='gpt-6-luna',effort='max')
            plan=call('sources')['atlas']['plan']
            allowed={(f['path'],n) for f in proposal['files'] for n in f['numbers']}
            arch={(n['path'],n['line']) for m in plan['architecture'] for n in m['nodes']}
            course={(n['path'],n['line']) for c in plan['chapters'] for n in c['steps']}
            intended={f['path'] for f in proposal['files']}
            assert arch<=allowed and course<=allowed
            assert {p for p,n in arch}==intended and {p for p,n in course}==intended
            full=[r for r in calls if r['kind'] in ('architecture','modules','chapters')]
            result=dict(run=label,preview=hashlib.sha256(wire(proposal['files'])).hexdigest(),
                        requests=len(calls),prompt_payload_bytes=sum(r['bytes'] for r in calls),
                        full_source_bytes=sum(r['source'] for r in full),
                        peak_phase_source_bytes=max((r['source'] for r in full),default=0),
                        timeouts=sum(r['timeout'] for r in calls),files=sorted(intended),
                        architecture_points=len(arch),course_points=len(course),
                        full_source_paths=sorted({p for r in full for p in r['paths']}),
                        audit_bytes=sum(r['bytes'] for r in calls if r['kind']=='order'),
                        reuse_noted=max((p.get('reused',0) for p in progress),default=0)
                        if any('reused' in p for p in progress) else None)
            return result
        original=analysis_jobs.Analysis
        class Observe(original):
            def __init__(self,db,scan,files,invoke,notify,collect,*args):
                super().__init__(db,scan,files,invoke,progress.append,collect,*args)
        with patch.object(desk.coach,'invoke',side_effect=fake),patch.object(desk.coach,'binary',side_effect=AssertionError('not offline')), \
             patch.object(desk.coach,'models',return_value=[dict(id='gpt-6-luna',name='Luna',efforts=['max'])]), \
             patch.object(analysis_jobs,'Analysis',Observe):
            outcome=[measure('cold'),measure('reopen')]
            changed.write_text(changed.read_text().replace('return ','return 1 + ',1))
            outcome.append(measure('edit'))
    print(json.dumps(outcome,ensure_ascii=False))


def main():
    if sys.argv[1:2]==['--worker']:
        worker(Path(sys.argv[2]).resolve(),sys.argv[3])
        return
    if len(sys.argv)!=2:
        raise SystemExit('Usage: python3 tests/compare-analysis.py PATH_TO_0_5_1_SOURCE_OR_APP_RESOURCES')
    old=Path(sys.argv[1]).resolve()
    report={}
    for scenario in SCENARIOS:
        versions=[]
        for code in (old,ROOT):
            outcome=subprocess.check_output([sys.executable,'-B',__file__,'--worker',code,scenario])
            versions.append(json.loads(outcome))
        for a,b in zip(*versions):
            assert a['preview']==b['preview'] and a['files']==b['files']
        assert all(result[1]['requests']==0 for result in versions)
        old_run,new_run=(v[0] for v in versions)
        assert new_run['requests']<old_run['requests']
        if scenario=='synthetic-timeout':
            assert old_run['timeouts']>0 and not new_run['timeouts']
        if scenario!='small':
            assert len(versions[1][2]['full_source_paths'])<len(new_run['files'])
            assert versions[1][2]['reuse_noted']>0
        report[scenario]=dict(zip(('0.5.1','0.5.2'),versions))
    print(json.dumps(report,ensure_ascii=False,indent=2))


if __name__=='__main__':main()
