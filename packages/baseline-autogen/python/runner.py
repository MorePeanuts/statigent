"""AutoGen AgentChat 的轮询团队。模型和 Notebook 都由评测进程提供。"""

import asyncio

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

SYSTEM_MESSAGE = """You are a data analysis assistant. Solve the user's task using Python.
A code executor runs your fenced Python code blocks in order in one persistent
Jupyter kernel. Use ```python blocks, print the results you need, and wait for
execution feedback before continuing. Use the given paths relative to the
current working directory. Save any requested files there. A message containing
code is an execution request only. Never include a final answer in that message.
When finished, provide the answer in the requested format without executable
code, followed by TERMINATE alone on the last line."""

MAX_MODEL_CALLS = 10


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


async def main():
    assistant = AssistantAgent(
        "assistant", model_client=PiClient(), system_message=SYSTEM_MESSAGE
    )
    executor = CodeExecutorAgent(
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
            and last.content.rstrip().splitlines()[-1:] == ["TERMINATE"]
            and not await executor.extract_code_blocks_from_messages([last])
        )

    team = RoundRobinGroupChat(
        [assistant, executor],
        termination_condition=FunctionalTermination(completed),
        max_turns=2 * MAX_MODEL_CALLS,
    )
    result = await team.run(task=task["prompt"])
    if not await completed(result.messages):
        raise RuntimeError(f"AutoGen did not finish: {result.stop_reason}")
    answer = result.messages[-1].content.rstrip().removesuffix("TERMINATE").strip()
    finish(answer, [message.model_dump(mode="json") for message in result.messages])


if __name__ == "__main__":
    asyncio.run(main())
