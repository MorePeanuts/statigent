"""AutoGen AgentChat 的轮询团队。模型和 Notebook 都由评测进程提供。"""

import asyncio
import re

from autogen_agentchat.agents import AssistantAgent, CodeExecutorAgent
from autogen_agentchat.conditions import FunctionalTermination
from autogen_agentchat.messages import TextMessage
from autogen_agentchat.teams import RoundRobinGroupChat
from autogen_core.code_executor import CodeExecutor, CodeResult
from autogen_core.models import (
    AssistantMessage,
    ChatCompletionClient,
    CreateResult,
    ModelFamily,
    RequestUsage,
    SystemMessage,
    UserMessage,
)
from bridge import finish, request, task

SYSTEM_MESSAGE = """You write messages for a Python code executor in a two-agent chat.
This is a text protocol. The executor reads Python fenced blocks directly from
your reply and runs them in a persistent offline Jupyter kernel. No API tool
call is needed. All listed files are already mounted at the given paths.
When input files are supplied, your FIRST reply must be executable Python
inside a fenced block. Start with ```python on its own line. For example:
```python
from pathlib import Path
print(list(Path("data").iterdir()))
```
Adapt the code to the task. Wait for the next message with the result.
Use the real files to compute the answer. Print results, inspect feedback and
fix errors in the same kernel. A message with code is only an execution request.
When done, send one message with the actual final answer in the requested
format, followed by TERMINATE. Do not send TERMINATE by itself."""

MAX_MODEL_CALLS = 10


def instructions(benchmark):
    if benchmark == "infiagent-dabench":
        return "Compute from the CSV. In the final message use @field[value] for each requested field, with computed values."
    if benchmark == "dsbench-analysis":
        return "Answer only the current question. Start your final message with FINAL ANSWER: and give all requested parts, including units."
    if benchmark == "dacomp-da":
        return "Use Python to write final_result.md and its linked PNGs before finishing. Check the files in the notebook, then confirm delivery."
    return ""


def initial_message(prompt, benchmark):
    # 将交付格式与本轮动作分开，避免把题面的答案模板当作首轮回复格式。
    if benchmark in ("infiagent-dabench", "dacomp-da") or (
        benchmark == "dsbench-analysis" and "\nInput files:\n" in prompt
    ):
        return prompt + (
            "\n\nYour next message goes to the notebook executor. Write the Python "
            "code to read the supplied data and compute or inspect what you need. "
            "Reply now with one Python block only, starting with ```python and "
            "ending with ``` on a separate line. Wait for the output before answering."
        )
    return prompt


def final_answer(text, benchmark):
    # 只接受助手明确提交的内容。代码块由执行器处理，不能从源码中取值。
    text = text.strip()
    if "```" in text:
        return None
    answer = re.sub(r"(?<!\w)TERMINATE$", "", text).strip()
    marked = answer != text
    if match := re.search(r"(?im)^FINAL ANSWER:\s*", answer):
        answer = answer[match.end() :].strip()
        marked = True
    if benchmark == "infiagent-dabench":
        if "[TERMINATE]" in answer:
            return None
        if re.fullmatch(r"(?:@\w+\[[^\]\n]+\][\s,;]*)+", answer):
            return answer
    return answer if marked and answer else None


class PiClient(ChatCompletionClient):
    def __init__(self):
        self.usage = RequestUsage(prompt_tokens=0, completion_tokens=0)

    @property
    def capabilities(self):
        return {"vision": False, "function_calling": False, "json_output": False}

    @property
    def model_info(self):
        return {
            **self.capabilities,
            "family": ModelFamily.UNKNOWN,
            "structured_output": False,
        }

    async def create(self, messages, **kwargs):
        roles = {
            SystemMessage: "system",
            UserMessage: "user",
            AssistantMessage: "assistant",
        }
        reply = request(
            "model",
            messages=[{"role": roles[type(m)], "content": m.content} for m in messages],
            timeout=600,
        )
        usage = RequestUsage(reply["promptTokens"], reply["completionTokens"])
        self.usage.prompt_tokens += usage.prompt_tokens
        self.usage.completion_tokens += usage.completion_tokens
        return CreateResult(
            content=reply["text"],
            finish_reason=reply["stopReason"],
            usage=usage,
            cached=False,
        )

    async def create_stream(self, messages, **kwargs):
        yield await self.create(messages, **kwargs)

    def actual_usage(self):
        return self.usage

    def total_usage(self):
        return self.usage

    def count_tokens(self, messages, *, tools=()):
        # 默认上下文不裁剪消息。此处只估计上下文占用，评测用量取 pi 返回值。
        return sum(len(m.content.encode("utf-8")) for m in messages)

    def remaining_tokens(self, messages, *, tools=()):
        return task["contextWindow"] - self.count_tokens(messages, tools=tools)

    async def close(self):
        pass


class NotebookExecutor(CodeExecutor):
    async def start(self):
        pass

    async def stop(self):
        pass

    async def restart(self):
        request("restart")

    async def execute_code_blocks(self, code_blocks, cancellation_token=None):
        outputs = []
        for block in code_blocks:
            result = request("execute", code=block.code, textOnly=True)
            outputs.append(result["content"])
            if result["status"] != "ok":
                if result["status"] == "timeout":
                    outputs.append("Execution timed out")
                return CodeResult(exit_code=1, output="\n".join(outputs))
        return CodeResult(exit_code=0, output="\n".join(outputs))


class NotebookAgent(CodeExecutorAgent):
    NO_CODE_BLOCKS_FOUND_MESSAGE = """No executable block or final answer was received.
To run Python, use three backticks on both fence lines, for example:
```python
from pathlib import Path
print(list(Path("data").iterdir()))
```
If finished, send your answer and TERMINATE in the same message. A bare TERMINATE is empty."""


async def main():
    benchmark = task.get("benchmark")
    assistant = AssistantAgent(
        "assistant",
        model_client=PiClient(),
        system_message=SYSTEM_MESSAGE + "\n" + instructions(benchmark),
    )
    executor = NotebookAgent(
        "executor",
        code_executor=NotebookExecutor(),
        sources=[assistant.name],
        supported_languages=["python"],
    )

    async def completed(messages):
        # 同一条消息中代码与终止标记并存时，优先执行代码并等待下一轮作答。
        last = messages[-1]
        return (
            isinstance(last, TextMessage)
            and last.source == assistant.name
            and not await executor.extract_code_blocks_from_messages([last])
            and final_answer(last.content, benchmark) is not None
        )

    team = RoundRobinGroupChat(
        [assistant, executor],
        termination_condition=FunctionalTermination(completed),
        max_turns=2 * MAX_MODEL_CALLS,
    )
    result = await team.run(task=initial_message(task["prompt"], benchmark))
    if await completed(result.messages):
        answer = final_answer(result.messages[-1].content, benchmark)
    elif benchmark == "dacomp-da":
        # 即使最后一轮用于执行代码，仍将工作区交给文件评分器核验。
        print("AutoGen stopped before confirmation:", result.stop_reason)
        answer = ""
    else:
        raise RuntimeError(f"AutoGen did not finish: {result.stop_reason}")
    finish(answer, [message.model_dump(mode="json") for message in result.messages])


if __name__ == "__main__":
    asyncio.run(main())
