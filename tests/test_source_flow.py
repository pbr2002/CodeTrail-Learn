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
    finally:
        cleanup()
    print("after try")
""")
        self.assertEqual([e['kind'] for e in result['functions'][0]['body']],['opaque'])
        self.assertIsNone(python_flow('def bad(:'))

    def test_bindings_qualified_methods_and_exceptions(self):
        result=python_flow("""import tkinter as tk
class Window:
    def __init__(self, root):
        tk.Button(root, text='加入', command=self.append)
        self.state.trace_add('write', self.changed)
        root.after(300, self.changed)
        root.bind('<Return>', self.append)
    def append(self):
        self.changed()
    def changed(self):
        try:
            if self.state:
                return True
        except ValueError:
            return False
def main():
    root=tk.Tk()
    Window(root)
    root.mainloop()
if __name__ == '__main__':
    raise SystemExit(main())
""")
        self.assertEqual(result['script'][-1]['yes'][0]['target'],'main')
        callbacks=result['window']['events']
        self.assertEqual([c['kind'] for c in callbacks],['button','change','timer','binding'])
        self.assertEqual(callbacks[0]['target'],'Window.append')
        f={fn['name']:fn for fn in result['functions']}
        self.assertEqual(f['Window.append']['body'][0]['target'],'Window.changed')
        self.assertEqual(f['Window.changed']['body'][0]['kind'],'try')
        self.assertEqual(f['Window.changed']['body'][0]['yes'][0]['kind'],'if')
