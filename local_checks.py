"""Run explicitly approved, small test sets against a disposable preview copy."""
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile


def execute(cmd,folder,env):
    with tempfile.TemporaryFile() as output:
        process=subprocess.Popen(cmd,cwd=folder,env=env,stdin=subprocess.DEVNULL,
                                 stdout=output,stderr=subprocess.STDOUT,start_new_session=True)
        try:
            code=process.wait(timeout=35)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid,signal.SIGKILL)
            process.wait()
            return '超过 35 秒，已停止本次检查。'
        output.seek(max(0,output.tell()-3000))
        log=output.read().decode(errors='replace').replace(str(folder),'临时副本')
        if code:
            return log.strip() or '退出码 '+str(code)
        if 'Ran 0 tests' in log:
            return '没有找到 unittest 测试用例。'
        return None


def run(root,q,read,kind,blocked,sensitive):
    sources=q.get('sources')
    if q.get('approved') is not True or not isinstance(sources,dict) or not 1<=len(sources)<=30:
        raise ValueError('请确认在可信代码副本中运行 1 至 30 个文件。')
    suffix=Path(q['name']).suffix
    if suffix not in ('.py','.kt') or q['name'] not in sources:
        raise ValueError('仅支持 Python unittest 与独立 Kotlin 练习。')
    files={}
    tests=[]
    size=0
    for name,sha in sources.items():
        if not isinstance(name,str) or Path(name).suffix!=suffix or blocked.search(name):
            raise ValueError('测试文件类型不匹配。')
        row=read(root,name)
        if row['sha']!=sha:
            raise ValueError('测试相关文件已变更，请重新预览。')
        value=q['text'] if name==q['name'] else row['text']
        size+=len(value.encode())
        if size>1500000 or sensitive.search(value):
            raise ValueError('测试副本过大或包含疑似凭据，未执行。')
        files[name]=value
        if kind(name)=='test':tests.append(name)
    if not tests:raise ValueError('未找到关联测试。')
    with tempfile.TemporaryDirectory(prefix='study-check-') as temp:
        folder=Path(temp).resolve()
        for name,text in files.items():
            dest=folder/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_text(text,encoding='utf-8')
        env=dict(HOME=str(folder),TMPDIR=str(folder),PATH='/usr/bin:/bin:/usr/sbin:/sbin',LANG='en_US.UTF-8')
        commands=[]
        if suffix=='.py':
            for test in tests:
                commands.append(['/usr/bin/python3','-I','-B','-c',
                  "import sys,unittest,runpy;sys.path[:0]=['.','src'];"
                  "import types;m=types.ModuleType('study_tests');m.__dict__.update(runpy.run_path(sys.argv[1]));"
                  "unittest.main(module=m,argv=['study'],verbosity=2)",test])
        else:
            compiler=next((k for k in [Path('/Applications/IntelliJ IDEA.app/Contents/plugins/Kotlin/kotlinc'),
                Path('/opt/homebrew/opt/kotlin/libexec'),Path('/usr/local/opt/kotlin/libexec')]
                if (k/'bin/kotlinc').is_file()),None)
            if not compiler:
                raise ValueError('找不到 Kotlin 编译器，未运行。支持 IntelliJ IDEA 和 Homebrew Kotlin。')
            jdk=Path('/Applications/IntelliJ IDEA.app/Contents/jbr/Contents/Home')
            if jdk.exists():env['JAVA_HOME']=str(jdk)
            java=str(jdk/'bin/java') if jdk.exists() else '/usr/bin/java'
            entries=[]
            for test in tests:
                names=re.findall(r'(?m)^fun\s+((?:check|test)\w*|main)\s*\(\s*\)',files[test])
                if not names or re.search(r'(?m)^\s*package\s',files[test]):
                    raise ValueError('仅支持无包名的顶层 check…()、test…() 或 main()。请在原工程运行框架测试。')
                entries.extend(names)
            if 'main' in entries and len(entries)>1:
                raise ValueError('发现多个测试入口，请在原工程运行。')
            harness=folder/'StudyPreviewRunner.kt'
            if harness.exists():raise ValueError('测试入口名称冲突。')
            harness.write_text('object StudyPreviewRunner { @JvmStatic fun main(args: Array<String>) {\n'
                              +'\n'.join(n+'()' for n in entries)+'\n}}',encoding='utf-8')
            commands=[['/bin/bash',str(compiler/'bin/kotlinc'),*[str(folder/n) for n in files],str(harness),'-d','classes'],
                      [java,'-cp','classes:'+str(compiler/'lib/kotlin-stdlib.jar'),'StudyPreviewRunner']]
        for i,cmd in enumerate(commands):
            error=execute(cmd,folder,env)
            if error:
                hint='编译未通过，请检查语法和缺少的依赖。' if suffix=='.kt' and i==0 else '检查未通过，请对照输出中的文件行号、断言和输入条件。'
                if 'IllegalArgumentException' in error:hint='输入触发了参数限制。核对测试是否应该预期异常。'
                if 'AssertionError' in error or 'Check failed' in error:hint='实际行为与断言不符，请核对期望值与新规则。'
                return dict(ok=False,summary=hint,output='输出含疑似凭据，已隐藏。' if sensitive.search(error) else error)
        return dict(ok=True,summary='预览副本中的关联测试已通过。',output='\n'.join(tests))
