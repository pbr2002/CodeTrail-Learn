"""Offline checks for automatic project-wide edits and its hard path boundary."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import desk


class ProjectAutoEdit(TestCase):
    def test_uses_project_candidates_and_never_writes_before_confirmation(self):
        with TemporaryDirectory() as td:
            base=Path(td).resolve()
            root=base/'project'
            root.mkdir()
            (root/'src').mkdir()
            files={'src/alpha.py':'def alpha():\n    return 1\n','src/beta.py':'def beta():\n    return 2\n'}
            for name,text in files.items():(root/name).write_text(text)
            (root/'private_key.py').write_text('do_not_send=True\n')
            received=[]
            def mock(_prompt,payload,_schema,_model,_effort):
                received.append(payload)
                return dict(answer='fixture',edits=[dict(name=f['name'],revised=f['text']+'# edit\n',notes=[]) for f in payload['files']])
            def proposal(question,**extra):
                return desk.run(dict(action='project_propose_auto',root=str(root),workspace=desk.project_id(root),question=question,**extra))
            with patch.object(desk,'HOME',base/'db'),patch.object(desk.coach,'invoke',mock):
                broad=proposal('给两个模块加注释',focus='src/alpha.py',context=dict(name='src/alpha.py',snippet='def alpha()'))
                self.assertEqual({v['source']['name'] for v in broad['edits']},set(files))
                self.assertEqual(received[-1]['optional_reference']['snippet'],'def alpha()')
                narrow=proposal('只修改 src/alpha.py，其他文件不要动。',focus='src/beta.py')
                self.assertEqual(narrow['files'],['src/alpha.py'])
                self.assertNotIn('focused_file',received[-1])
                dir_scope=proposal('仅限 src/ 目录，给模块加注释。')
                self.assertEqual(set(dir_scope['files']),set(files))
                with self.assertRaisesRegex(ValueError,'未保存草稿'):
                    proposal('只修改 src/alpha.py',exclude=['src/alpha.py'])
                with self.assertRaisesRegex(ValueError,'不在当前项目'):
                    proposal('只修改 ../outside.py')
                self.assertEqual(received[-1]['scope_kind'],'用户明确限定')
                for name,text in files.items():self.assertEqual((root/name).read_text(),text)
            with patch.object(desk,'HOME',base/'db'),patch.object(desk.coach,'invoke',lambda *_:dict(answer='bad',edits=[
                    dict(name='../outside.py',revised='pass',notes=[])])):
                with self.assertRaisesRegex(ValueError,'未提供或重复'):
                    proposal('更新所有相关模块')
            self.assertFalse((base/'outside.py').exists())
