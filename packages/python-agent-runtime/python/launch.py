"""-I 启动时仅加入受信任的桥接模块目录，不从工作区加载 Python 模块。"""

import runpy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
runpy.run_path(sys.argv[1], run_name="__main__")
