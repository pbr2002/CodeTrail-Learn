import tempfile
from pathlib import Path
import unittest
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desk import local_sources, project_map

class CoverageTests(unittest.TestCase):
    def test_scope_page_and_single(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder).resolve()
            for name in ['alpha','zeta']:
                (root/name).mkdir()
            for i in range(242):
                (root/'alpha'/f'item{i:03}.js').write_text(f'function fn{i}() {{ return {i}; }}')
            (root/'zeta'/'main.js').write_text('if (input) out();')
            (root/'zeta'/'auth_tokens.js').write_text('const empty=[]')
            (root/'zeta'/'example.d.ts').write_text('declare const sample: string')
            (root/'zeta'/'misc.txt').write_text('notes')
            a=local_sources(root,{})
            ca=a['coverage']
            self.assertEqual(ca['included'],240)
            self.assertEqual(ca['candidateCount'],243)
            self.assertEqual(ca['excluded'],2)
            self.assertTrue(ca['more'])
            b=local_sources(root,{'offset':ca['end']})
            self.assertEqual(b['coverage']['included'],3)
            self.assertFalse(b['coverage']['more'])
            self.assertEqual(len({e['path'] for e in a['files']+b['files']}),243)
            zeta=local_sources(root,{'scope':'zeta'})
            self.assertEqual([e['path'] for e in zeta['files']],['zeta/main.js'])
            self.assertEqual(project_map(root,{'scope':'zeta'})['count'],4)
            one=local_sources(root,{'scope':'alpha','only':'alpha/item241.js'})
            self.assertEqual(one['coverage']['included'],1)
            self.assertEqual(one['files'][0]['path'],'alpha/item241.js')
            with self.assertRaises(ValueError):local_sources(root,{'scope':'../'})
            with self.assertRaises(ValueError):local_sources(root,{'scope':'zeta','only':'alpha/item241.js'})

if __name__=='__main__':
    unittest.main()
