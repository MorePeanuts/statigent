"""Run one tool command; closing the Docker exec stdin cancels its process group."""

import os
import select
import signal
import subprocess
import sys

command = subprocess.Popen(
    sys.argv[1:], stdin=subprocess.DEVNULL, start_new_session=True
)
try:
    while command.poll() is None:
        if select.select([sys.stdin], [], [], 0.1)[0]:
            break
finally:
    try:
        os.killpg(command.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    status = command.wait()

sys.exit(status if status >= 0 else 128 - status)
