"""保留官方 DatawiseAgent 的会话、规划、执行、调试与回退流程。"""

import asyncio
import json
import math
import os
import sys
import uuid
from pathlib import Path

from bridge import finish, request, task

# cwd 是每道题独立的上游源码副本，任务文件只在执行环境中可见。
sys.path.insert(0, os.getcwd())
modeling = task.get("benchmark") == "dsbench-modeling"
if modeling:
    os.environ["CUSTOM_CONFIG"] = "configs/datamodeling.yaml"

from datawiseagent.agents import datawise_agent as dw
from datawiseagent.coding.jupyter.jupyter_client import JupyterKernelClient
from datawiseagent.llms import llm_registry
from datawiseagent.memory import session as memory


@llm_registry.register("pi")
class PiChat(dw.OpenAIChat):
    last_text: str = ""

    async def agenerate_response(self, prepend_prompt, history, append_prompt, **kwargs):
        def prompts(value):
            return [value] if isinstance(value, str) else value

        messages = self.construct_messages(
            prompts(prepend_prompt), history, prompts(append_prompt)
        )
        # 由 pi 在单次模型调用内重试瞬时连接错误，避免重跑已经完成的训练。
        result = request(
            "model",
            messages=messages,
            temperature=self.args.temperature,
            maxRetries=self.max_retry,
            timeout=600,
        )
        self.last_text = result["text"]
        return dw.LLMResult(
            role="assistant",
            content=self.last_text,
            send_tokens=result["promptTokens"],
            recv_tokens=result["completionTokens"],
            total_tokens=result["promptTokens"] + result["completionTokens"],
        )


class Kernel:
    async def wait_for_ready(self):
        return True

    async def execute(self, code, timeout_seconds):
        result = request(
            "execute", code=code, timeout=math.ceil(timeout_seconds), textOnly=True
        )
        output = result["content"]
        if result["status"] == "timeout":
            output = "Timeout waiting for output from code block."
        return JupyterKernelClient.ExecutionResult(result["status"] == "ok", output, [])


class Executor(dw.JupyterCodeExecutor):
    def __init__(self):
        self._jupyter_kernel_client = Kernel()
        self._timeout = 300

    async def check_jupyter_kernel_health(self):
        # 内核生命周期由项目的 Notebook 管理。
        pass

    async def restart(self):
        # Session.rerun_cells 会按官方保留的历史重放。
        request("restart")


class Workspace:
    def __init__(self, *args):
        self.root_dir = Path(task["cwd"])

    def fetch_workspace_status(self):
        return request("workspace", action="list")

    def initialize(self, maintained_dirs):
        request("workspace", action="reset")


class Session(memory.Session):
    def workspace_root_dir(self):
        return self.workspace.root_dir


async def main():
    memory.FileSystem = Workspace
    dw.llm_config.update(llm_type="pi", model=task["model"])
    dw.CURRENT_WORKSPACE_STRUCTURE_AND_STATUS = """
The notebook working directory is ${workspace_root_dir}. Read inputs from ./data/.
Use ./working/ for intermediate files (cleared on rollback). Save deliverables
at the exact paths requested by the user, relative to the notebook directory.
The environment is offline. Use preinstalled packages.
Current files and directories:
${workspace_status}
"""
    dw.HYBRID_WORKFLOW = dw.HYBRID_WORKFLOW.replace("./input/", "./artifacts/")
    agent = dw.DatawiseAgent(uuid.uuid4())
    session = Session(dw.CellHistoryMemory(), agent.user_root_dir, agent.user_id)
    session.code_executor = Executor()
    agent.sessions[session.session_id] = session

    # 上游默认在线安装依赖并探测 GPU，改为查询镜像中已有的版本。
    code = """import sys
from importlib.metadata import version
import pandas as pd
pd.options.display.notebook_repr_html = False
print(sys.version)
for package in ['pandas', 'numpy', 'matplotlib', 'scikit-learn']:
    print(package, version(package))"""
    if modeling:
        code += "\nimport os\nos.makedirs('artifacts', exist_ok=True)"
    cell = dw.CodeCell(role="assistant", name="Datawise_Agent", content=code)
    output = await agent._execute_cells(session, [cell])
    session.chat_history.initialize([cell, *output])

    _, response = await agent.chat(
        session.session_id,
        task["prompt"],
        work_mode="jupyter+script" if modeling else "jupyter",
    )
    node = session.chat_history.current_node
    if node.action_signal == dw.FULFILL_INSTRUCTION:
        summary = "\n".join(
            cell.content
            for cell in node.cells_generated
            if isinstance(cell, dw.MarkdownCell)
        )
        # 上游只解析围栏中的单元格。完成标记后直接给出纯文本时保留原回答。
        final = summary or agent.llm.last_text
        response = final.strip().removeprefix(dw.FULFILL_INSTRUCTION).strip() or response
    finish(response, json.loads(session.session_json_path.read_text()))


asyncio.run(main())
