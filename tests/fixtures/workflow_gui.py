"""Static fixture only. Tests parse this file, never run its interface."""
import tkinter as tk
from tkinter import filedialog
import pandas as pd


class Demo:
    def __init__(self, root):
        self.selected = tk.StringVar()
        self.book = None
        tk.Button(root, text='Choose input…', command=self.select).pack()
        tk.Button(root, text='Load records', command=self.load).pack()
        tk.Button(root, text='Keep result', command=self.accept).pack()

    def select(self):
        path = filedialog.askopenfilename()
        if path:
            self.selected.set(path)

    def load(self):
        path = self.selected.get()
        if not path:
            return
        self.book = pd.read_csv(path)

    def accept(self):
        if self.book is None:
            return
        self.save_and_advance()

    def save_and_advance(self):
        try:
            self.book.to_csv('reviewed.csv')
            candidate = self.find_next_item()
            if candidate is None:
                return
            print(candidate)
        except OSError:
            return

    def find_next_item(self):
        return self.book.iloc[0]


def main():
    root = tk.Tk()
    Demo(root)
    root.mainloop()


if __name__ == '__main__':
    main()
