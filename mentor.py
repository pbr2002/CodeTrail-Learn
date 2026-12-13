"""Opt-in Codex turn capture and private learning reports. No network transport."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import webbrowser

from changes import BASE, cache_for, git, make_patch, snapshot, store

GUIDE = """本轮用户选择 CodeTrail 读改动。完成原任务与验证后，按阅读顺序，用中文简短解释本轮实际改动。
每个关键改动单独一行，以 CT| 开头，严格使用以下格式，最多 8 行。仅填写实际修改的行，不使用表头、代码围栏或 Markdown。
CT|相对仓库根目录的文件路径|修改后行号|本步标题|原来怎样|现在怎样及原因|具体输入与结果举例|一个理解问题
新增行的原来一栏可写“原先没有此步骤”。仅删除的行用负的原行号。行号用具体整数，字段内不要出现竖线。
一个步骤只教一个概念，明确区分推测与验证。不要包含凭据、个人信息、业务原文或大段代码。没有修改就不写 CT 行。"""


def root_of(path):
    return Path(os.fsdecode(git(Path(path).expanduser(), 'rev-parse', '--show-toplevel')).rstrip('\n')).resolve()


def guides(text):
    rows=[]
    for line in text.splitlines():
        parts=[s.strip() for s in line.strip().split('|')]
        if len(parts)!=8 or parts[0]!='CT' or not re.fullmatch(r'-?[1-9]\d{0,7}',parts[2]):
            continue
        if not all(parts) or any(len(x)>800 for x in parts):
            continue
        _,file,number,title,old,new,example,question=parts
        rows.append(dict(file=file.removeprefix('./'),line=int(number),title=title,old=old,
                         new=new,example=example,question=question))
        if len(rows)>=8:
            break
    return rows


def html_for(data):
    template=(BASE/'index.html').read_text(encoding='utf-8')
    encoded=json.dumps(data,ensure_ascii=True).replace('<',r'\u003c').replace('>',r'\u003e')
    return template.replace('/*local-patch*/null',encoded,1)


def read_data(path):
    # Extract data only. Never run scripts from a previously saved report.
    text=path.read_text(encoding='utf-8')
    raw=text.split('const embeddedReview=',1)
    if len(raw)!=2:
        raise ValueError('请提供 CodeTrail 生成的本地对照页。')
    obj=json.loads(raw[1].splitlines()[0])
    if not isinstance(obj,dict) or not isinstance(obj.get('patch'),str):
        raise ValueError('此文件没有可用的改动。')
    return obj


def native_binary():
    if sys.platform!='darwin':
        raise ValueError('AI 阅读窗口目前支持 macOS。')
    folder=cache_for(BASE.parent.parent / 'codetrail-native-cache')
    source=BASE/'Study.swift'
    target=folder/('Study-'+hashlib.sha256(source.read_bytes()).hexdigest()[:16])
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=folder) as td:
            tmp=Path(td)/'Study'
            subprocess.run(['/usr/bin/swiftc','-module-cache-path',str(folder/'Modules'),str(source),
                            '-o',str(tmp)],check=True,timeout=90)
            os.replace(tmp,target)
    return target


def launch(path=None):
    # A native page has a single, explicit "ask" bridge. No localhost listener.
    try:
        binary=native_binary()
        current=read_data(path) if path else None
        with tempfile.TemporaryFile() as html:
            guide=json.dumps(str(BASE/'CODETRAIL.md')).replace('<',r'\u003c')
            page=html_for(current).replace('/*guide-path*/null',guide,1)
            html.write(page.encode())
            html.seek(0)
            subprocess.Popen([str(binary),sys.executable,str(BASE/'coach.py')],stdin=html,
                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True,cwd=BASE)
    except (OSError,subprocess.SubprocessError,ValueError):
        print('AI 窗口暂不可用，尝试离线浏览器。',file=sys.stderr)
        webbrowser.open((path or (BASE/'index.html')).as_uri())


def latest():
    from changes import CACHE
    entries=list(CACHE.glob('*/Review.html'))+list(CACHE.glob('*/Lesson.html'))
    return max(entries,key=lambda p:p.stat().st_mtime) if entries else None


def capture(root,key,action,text='',auto=False,show=True):
    cache=cache_for(root)
    start=cache/('ct-'+key+'.json')
    if action=='cancel':
        start.unlink(missing_ok=True)
        return
    if action=='begin':
        if not start.exists() or not auto:
            snapshot(root,git(root,'rev-parse','--verify','HEAD').decode().strip(),start)
        return
    if not start.exists():
        if auto:return
        raise ValueError('找不到本轮起点。请先执行 begin，或用 Review.command 查看所有未提交改动。')
    state=json.loads(start.read_text(encoding='utf-8'))
    patch,skipped=make_patch(root,state['head'],state)
    if '\n@@ ' not in patch:
        start.unlink()
        return
    data=dict(patch=patch,skipped=skipped,label='任务起点 '+state['time']+' 至结束 · 期间净改动',
              lessons=guides(text))
    target=cache/'Lesson.html'
    store(target,html_for(data))
    start.unlink()
    if show:launch(target)
    return target


def hook(payload,allowed,show=True):
    event=payload.get('hook_event_name')
    if event not in ('UserPromptSubmit','Stop','Interrupt') or payload.get('agent_id'):
        return {}
    if event=='UserPromptSubmit' and not re.match(r'^\s*CodeTrail(?:[：:\s]|$)',payload.get('prompt',''),re.I):
        return {}
    if not payload.get('turn_id') or not payload.get('cwd'):
        return {}
    cwd=Path(payload['cwd']).resolve()
    if allowed!=cwd and allowed not in cwd.parents:
        return {}
    if root_of(cwd)!=allowed:
        return {}
    key=hashlib.sha256(json.dumps([payload.get('session_id'),payload['turn_id']]).encode()).hexdigest()[:32]
    if event=='UserPromptSubmit':
        capture(allowed,key,'begin',auto=True)
        return {'hookSpecificOutput':{'hookEventName':event,'additionalContext':GUIDE}}
    if event=='Interrupt':
        capture(allowed,key,'cancel')
        return {}
    report=capture(allowed,key,'finish',payload.get('last_assistant_message') or '',auto=True,show=show)
    return {'systemMessage':'CodeTrail 本地讲解已生成：'+str(report)} if report else {}


def configure(root,enable):
    home=Path(os.getenv('CODEX_HOME') or Path.home()/'.codex').expanduser()
    target=home/'hooks.json'
    if target.is_symlink():
        raise ValueError('hooks.json 是符号链接，请手动配置。')
    home.mkdir(mode=0o700,parents=True,exist_ok=True)
    raw=target.read_text(encoding='utf-8') if target.exists() else '{}'
    config=json.loads(raw)
    if not isinstance(config,dict) or not isinstance(config.get('hooks',{}),dict):
        raise ValueError('现有 hooks.json 格式不兼容，未更改。')
    events=config.setdefault('hooks',{})
    command=shlex.join([sys.executable,str(BASE/'mentor.py'),'hook',str(root)])
    for name in ('UserPromptSubmit','Stop','Interrupt'):
        entry={'hooks':[{'type':'command','command':command,'timeout':3 if name=='Interrupt' else 120}]}
        items=events.get(name,[])
        if not isinstance(items,list):raise ValueError('现有事件格式不兼容，未更改。')
        items=[item for item in items if item!=entry]
        if enable:items.append(entry)
        if items:events[name]=items
        else:events.pop(name,None)
    if config==json.loads(raw) or (not enable and not target.exists()):
        return
    if target.exists():
        backup=home/'hooks.before-codetrail.json'
        if not backup.exists():store(backup,raw)
    store(target,json.dumps(config,indent=2,ensure_ascii=False)+'\n')
    print('已更新',target)
    if enable:print('请新开 Codex 会话并检查 /hooks，审核三个 CodeTrail 命令后再使用。')


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('action',choices=['begin','finish','open','hook','install','uninstall','prepare'])
    p.add_argument('path',nargs='?')
    p.add_argument('--no-open',action='store_true')
    args=p.parse_args()
    if args.action=='hook':
        try:
            result=hook(json.load(sys.stdin),Path(args.path).resolve(),not args.no_open)
        except Exception:
            result={'systemMessage':'CodeTrail 没有完成本轮对照。请检查 Git 项目与临时目录权限。'}
        print(json.dumps(result))
        return
    if args.action=='prepare':
        print(native_binary())
        return
    if args.action=='open':
        target=Path(args.path).resolve() if args.path else latest()
        if target:print(target)
        if not args.no_open:launch(target)
        return
    root=root_of(args.path or '.')
    if args.action in ['install','uninstall']:
        configure(root,args.action=='install')
        return
    notes=sys.stdin.read() if args.action=='finish' and not sys.stdin.isatty() else ''
    thread=os.environ.get('CODEX_THREAD_ID','')
    key='manual-'+hashlib.sha256(thread.encode()).hexdigest()[:16]
    result=capture(root,key,args.action,notes,show=not args.no_open)
    if args.action=='begin':print('起点已保存。完成后请把导读行作为标准输入交给 finish。\n'+GUIDE)
    else:print(result or '本轮没有新的文本改动。')


if __name__=='__main__':
    try:main()
    except (OSError,ValueError,subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
