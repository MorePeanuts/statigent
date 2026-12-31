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


def requirement(prompt, benchmark):
    delivery = {
        "infiagent-dabench": (
            "The last task must compute and print the final answer from the CSV. "
            "Print all requested @field[value] pairs together, using the exact field "
            "names, rounding and units in the question. Do not print placeholders."
        ),
        "dsbench-analysis": (
            "The last task must print one explicit answer to the current question, "
            "including every part, option and unit requested. Prefix it with FINAL ANSWER:. "
            "Background deliverables and previous questions are context only."
        ),
        "dacomp-da": (
            "Reserve the last task for writing final_result.md with the computed findings "
            "and relative links to your saved PNG charts. In that task use Python to check "
            "that the report and referenced files exist and are nonempty before finishing."
        ),
    }.get(benchmark)
    if not delivery:
        return prompt
    return (
        prompt + "\n\nExecution and delivery requirements:\n"
        "Use one persistent offline Jupyter kernel, preinstalled packages and the given "
        "relative paths. Include the delivery step in the plan. " + delivery
    )


def submission(tasks, benchmark):
    for step in reversed(tasks):
        if benchmark == "dsbench-analysis":
            match = re.search(r"(?im)^\s*FINAL ANSWER:\s*", step.result)
            if match and (answer := step.result[match.end() :].strip()):
                return answer
        elif benchmark == "infiagent-dabench":
            # 同一单元格可能先打印检查日志，再分行提交字段。
            match = re.search(r"(?m)^[ \t]*(?:@\w+\[[^\]\n]+\][\s,;]*)+\Z", step.result)
            if match:
                return match.group().strip()
    return tasks[-1].result.strip()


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

        helper = "import json\nimport pandas as pd\n" + inspect.getsource(
            get_column_info
        )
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
        result = request(
            "execute", code=notebook_code(cell.source), timeout=self.timeout
        )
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
                # 桥接层只传来纯文本。MetaGPT 在 display_data 分支只读取图片。
                outputs.append(
                    {"output_type": "execute_result", "data": {"text/plain": text}}
                )
        success, text = self.parse_outputs(outputs)
        return success and result["status"] == "ok", text


async def main():
    # Planner 和 CheckData 会自己创建 Action，必须在构造角色前统一注册。
    LLM_REGISTRY.register(LLMType.OPENAI, PiLLM)
    # plan_and_act 默认仅给规划器传入原题，代码生成也需要数据路径与输出格式。
    benchmark = task.get("benchmark")
    prompt = requirement(task["prompt"], benchmark)
    agent = DataInterpreter(user_requirement=prompt, execute_code=TaskExecutor())
    await agent.run(prompt)
    plan = agent.planner.plan
    if not plan.tasks or not all(t.is_finished and t.is_success for t in plan.tasks):
        raise RuntimeError("Data Interpreter did not complete its plan")
    finish(submission(plan.tasks, benchmark), plan.model_dump(mode="json"))


if __name__ == "__main__":
    asyncio.run(main())
