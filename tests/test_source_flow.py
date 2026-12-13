import unittest
from source_flow import python_flow


class PythonFlowTests(unittest.TestCase):
    def test_only_parse(self):
        result=python_flow("""if __name__ == '__main__':
    raise RuntimeError("must not execute")
""")
        self.assertEqual(result['script'][0]['yes'][0]['kind'],'raise')

    def test_utf8_and_elif(self):
        model=python_flow("""def main():
    if 名称 == '样例':
        return "ok"
    elif ready():
        print("second")
    else:
        for item in items:
            if complete(item):
                break
            act(item)
        return "other"
""")['functions'][0]['body'][0]
        self.assertEqual(model['title'],"名称 == '样例'？")
        self.assertEqual(model['no'][0]['no'][0]['yes'][0]['yes'][0]['kind'],'break')

    def test_unparsed_never_connects_past_boundary(self):
        result=python_flow("""def main():
    try:
        check()
    except ValueError:
        pass
    print("after try")
""")
        self.assertEqual([e['kind'] for e in result['functions'][0]['body']],['opaque'])
        self.assertIsNone(python_flow('def bad(:'))
