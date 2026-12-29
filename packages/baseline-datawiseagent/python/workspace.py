"""在任务环境中列出工作区，回退时只清空智能体的临时目录。"""

import os
import shutil
import sys
from pathlib import Path

working = Path("working")
if sys.argv[1] == "reset":
    if working.is_symlink() or working.is_file():
        working.unlink()
    elif working.is_dir():
        shutil.rmtree(working)
working.mkdir(exist_ok=True)

if sys.argv[1] == "list":
    count = 0
    for root, dirs, files in os.walk("."):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in dirs + sorted(files):
            if name.startswith(".") or name == "analysis.ipynb":
                continue
            if count == 200:
                print("...")
                sys.exit()
            print(Path(root) / name, "/" if name in dirs else "", sep="")
            count += 1
