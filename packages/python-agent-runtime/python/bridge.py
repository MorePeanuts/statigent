"""每道题独立进程。stdin 接收回复，fd 3 发送请求，stdout/stderr 只记录日志。"""

import itertools
import json
import os
import sys

channel = os.fdopen(3, "w", encoding="utf-8")
ids = itertools.count(1)
task = json.loads(sys.stdin.readline())


def _send(**message):
    print(json.dumps(message, ensure_ascii=False), file=channel, flush=True)


def request(kind, **payload):
    # 两个智能体都串行交替请求模型和内核，一次只有一个未完成的请求。
    seq = next(ids)
    _send(type=kind, id=seq, **payload)
    reply = json.loads(sys.stdin.readline())
    if reply["id"] != seq:
        raise RuntimeError("Unexpected response ID")
    return reply["result"]


def finish(answer, session):
    _send(type="finish", answer=answer, session=session)
