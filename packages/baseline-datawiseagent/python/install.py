"""上游没有 Python 打包元数据。固定提交并校验归档，仅安装源码、配置和许可。"""

import hashlib
import io
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

REVISION = "64f3164869fa2558e7385d0e33a241aee2baf37f"
SHA256 = "eabd382791898b0aff86fdd8a0d0eee3516585d13bcbef0eb386233f60be5eb4"
URL = f"https://codeload.github.com/zimingyou01/DatawiseAgent/zip/{REVISION}"


def install():
    root = Path(__file__).parent / ".venv"
    target = root / "upstream"
    if (target / REVISION).exists():
        return
    if len(sys.argv) > 1:
        data = Path(sys.argv[1]).read_bytes()
    else:
        data = subprocess.check_output(
            ["curl", "-fsSL", "--retry", "3", "--max-time", "120", URL]
        )
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("DatawiseAgent source archive checksum mismatch")
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            prefix = f"DatawiseAgent-{REVISION}/"
            for name in archive.namelist():
                path = name.removeprefix(prefix)
                if path == "LICENSE" or (
                    path.startswith(("datawiseagent/", "configs/"))
                    and path.endswith((".py", ".yaml"))
                ):
                    archive.extract(name, tmp)
        source = Path(tmp) / prefix
        (source / REVISION).touch()
        if target.exists():
            target.rename(Path(tmp) / "old")
        source.rename(target)


if __name__ == "__main__":
    install()
