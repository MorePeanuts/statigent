import asyncio
import inspect
import re
from textwrap import indent

from bridge import finish, request, task
from metagpt.actions.di.execute_nb_code import ExecuteNbCode
from metagpt.configs.llm_config import LLMType
from metagpt.provider.llm_provider_registry import LLM_REGISTRY
from metagpt.provider.openai_api import OpenAILLM
from metagpt.roles.di.data_interpreter import DataInterpreter


class PiLLM(OpenAILLM):
    def _init_client(self):
        self.model = self.config.model

    async def acompletion_text(self, messages, stream=False, timeout=0):
        return request(
            "model",
            messages=messages,
            temperature=self.config.temperature,
            maxTokens=self.config.max_token,
            timeout=self.get_timeout(timeout),
        )["text"]


def notebook_code(source):
    # CheckData 提示词要求导入此函数。评测镜像没有 MetaGPT，随单元格发送官方实现。
    def inline_helper(match):
        from metagpt.tools.libs.data_preprocess import get_column_info

        helper = "import json\nimport pandas as pd\n" + inspect.getsource(get_column_info)
        return indent(helper, match[1])

    return re.sub(
        r"^([ \t]*)from metagpt\.tools\.libs\.data_preprocess import get_column_info[ \t]*$",
        inline_helper,
        source,
        flags=re.MULTILINE,
    )


class TaskExecutor(ExecuteNbCode):
    # 内核由 TaskEnvironment 管理。保留官方 run、parse_outputs 和重试逻辑。
    def set_nb_client(self):
        pass

    async def build(self):
        pass

    async def terminate(self):
        pass

    async def run_cell(self, cell, cell_index):
        result = request("execute", code=notebook_code(cell.source), timeout=self.timeout)
        if result["status"] == "timeout":
            return False, "Cell execution timed out: execution exceeded the time limit."

        outputs = []
        for item in result["outputs"]:
            kind, text = item["kind"], item["text"]
            if kind == "stream":
                outputs.append({"output_type": kind, "text": text})
            elif kind == "error":
                outputs.append({"output_type": kind, "traceback": [text]})
            else:
                outputs.append({"output_type": kind, "data": {"text/plain": text}})
        success, text = self.parse_outputs(outputs)
        return success and result["status"] == "ok", text


async def main():
    # Planner 和 CheckData 会自己创建 Action，必须在构造角色前统一注册。
    LLM_REGISTRY.register(LLMType.OPENAI, PiLLM)
    # plan_and_act 默认仅给规划器传入原题，代码生成也需要数据路径与输出格式。
    agent = DataInterpreter(user_requirement=task["prompt"], execute_code=TaskExecutor())
    await agent.run(task["prompt"])
    plan = agent.planner.plan
    if not plan.tasks or not all(t.is_finished and t.is_success for t in plan.tasks):
        raise RuntimeError("Data Interpreter did not complete its plan")
    finish(plan.tasks[-1].result.strip(), plan.model_dump(mode="json"))


if __name__ == "__main__":
    asyncio.run(main())
