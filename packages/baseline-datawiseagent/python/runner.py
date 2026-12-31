"""保留官方 DatawiseAgent 的会话、规划、执行、调试与回退流程。"""

import asyncio
import json
import math
import os
import re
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

    async def agenerate_response(
        self, prepend_prompt, history, append_prompt, **kwargs
    ):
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


class History(dw.CellHistoryMemory):
    # 规划回复缺少有效动作时，上游默认回退。如果没有替换单元格，
    # 历史可能只剩用户指令，此时上游会读取指令之后不存在的单元格。
    def find_last_step(self):
        if not self.cells or isinstance(self.cells[-1], dw.UserCell):
            return None
        return super().find_last_step()

    def clear_last_step(self, action_signal=dw.ITERATE_ON_LAST_STEP):
        if self.find_last_step() is not None:
            super().clear_last_step(action_signal)


class Session(memory.Session):
    def workspace_root_dir(self):
        return self.workspace.root_dir


def requirement(prompt, benchmark):
    delivery = {
        "infiagent-dabench": (
            "Compute the answer from the CSV in the notebook. In your completion "
            "Markdown cell give only the requested @field[value] pairs with actual "
            "computed values. Preserve all field names and rounding instructions."
        ),
        "dsbench-analysis": (
            "Answer only the current question. In your completion Markdown cell "
            "give a clear final answer including all requested parts, options and units."
        ),
        "dacomp-da": (
            "Before declaring completion, execute Python to write final_result.md "
            "and its linked PNG files outside working/. Verify the files on disk. "
            "A Markdown cell alone does not create the report."
        ),
    }.get(benchmark)
    return prompt + "\n\nDelivery requirements:\n" + delivery if delivery else prompt


def submission(node, last_text, benchmark):
    # fetch_response() 会包含上次用户输入后的所有单元格，不能作为最终答案。
    if node.action_signal != dw.FULFILL_INSTRUCTION:
        if benchmark in ("dacomp-da", "dsbench-modeling"):
            # 文件任务仍由评分器检查已落盘的文件。
            return ""
        raise RuntimeError("DatawiseAgent did not finish its plan")
    # 上游会重新推断围栏语言，单独的选项字母可能被识别为 Python。
    # 仅在官方状态机已确认完成时读取本轮的交付文本。
    blocks = re.findall(r"```([^\n]*)\n(.*?)```", last_text, re.DOTALL)
    if blocks:
        return "\n".join(
            body.strip() for lang, body in blocks if lang.strip().lower() == "markdown"
        ).strip()
    # 与上游动作识别保持一致，允许完成标记省略尖括号。
    _, _, answer = last_text.partition(dw.FULFILL_INSTRUCTION.strip("<>"))
    return answer.lstrip(">]").strip() if "```" not in answer else ""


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
    dw.PLANNING_APPEND_PROMPT += (
        "\nYou are now planning. The execution signal <end_step> is invalid here. "
        "When finished, start with <Fulfill USER INSTRUCTION> and put the requested "
        "answer in a fenced markdown cell. Otherwise provide the new step goal."
    )
    agent = dw.DatawiseAgent(uuid.uuid4())
    session = Session(History(), agent.user_root_dir, agent.user_id)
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

    await agent.chat(
        session.session_id,
        requirement(task["prompt"], task.get("benchmark")),
        work_mode="jupyter+script" if modeling else "jupyter",
    )
    response = submission(
        session.chat_history.current_node, agent.llm.last_text, task.get("benchmark")
    )
    finish(response, json.loads(session.session_json_path.read_text()))


if __name__ == "__main__":
    asyncio.run(main())
