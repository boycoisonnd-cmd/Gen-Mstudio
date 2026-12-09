"""Absolute package import for PyInstaller entry point."""
import os
import sys

if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

from gen_mstudio.__main__ import main

if __name__ == "__main__":
    main()
