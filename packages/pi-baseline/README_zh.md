# pi-baseline

`pi-baseline` 是一个面向数据分析任务的单智能体基线。它沿用 `pi-coding-agent` 的 ReAct 循环：模型根据问题选择分析步骤，调用工具查看数据或执行计算，再依据实际结果决定下一步，直到可以给出结论。

## 架构与设计

```mermaid
flowchart TD
    task["分析任务"] --> agent["模型 · 由 pi 驱动 ReAct 循环"]
    prompt["数据分析系统提示词"] --> agent
    agent -->|选择分析步骤| tools{"本次会话的工具集"}
    tools --> general["通用工具 · 文件与 Bash"]
    tools --> notebook["Notebook 工具 · Jupyter 单元格"]
    general --> workspace["任务工作区 · 本地或 Docker"]
    notebook --> workspace
    workspace -->|工具返回数据、计算结果或错误| agent
    agent -->|完成分析| answer["最终回答"]
```

系统提示词引导模型根据数据作答，并说明如何使用当前工具。每次会话提供一套工具：使用通用工具时，模型可以编写和运行脚本；使用 Notebook 工具时，模型可以逐个执行单元格，复用内核中的变量和中间结果。工具集和执行后端可以独立选择，因此两种分析方式可以在相同的后端上比较。

## 快速使用

`runAnalysis(task, options?)` 的第一个参数是必填的任务描述字符串，写明要分析的数据和希望回答的问题。如果数据已放入任务工作区，可以在描述中引用相对路径，例如 `data/sales.csv`。第二个参数是可选配置对象，按需填写。调用成功后，`await` 得到最终回答的文本。

```ts
import { runAnalysis } from "pi-baseline";

const answer = await runAnalysis(
  "过去三个月的销量依次为 80、100、90 件，计算每月环比增长率。",
  { model: "deepseek/deepseek-flash", toolset: "notebook" },
);
console.log(answer);
```

| 配置项            | 填写方式与默认行为                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `model`           | 填 `"提供商/模型 ID"`，如上例，也可传入 pi SDK 的模型对象。省略时使用项目配置的默认模型。                                                                          |
| `thinkingLevel`   | 填模型支持的 pi 推理等级，例如 `"high"`。pi 负责转换为提供商参数。省略时使用 SDK 的默认选择。                                                                      |
| `toolset`         | `"general"` 使用文件和 Bash 工具（默认）；`"notebook"` 使用 Jupyter 单元格工具。                                                                                   |
| `systemPrompt`    | 填完整的系统提示词字符串，会替换默认提示词。省略时使用与工具集配套的数据分析提示词。                                                                               |
| `environment`     | 传入已创建的 `TaskEnvironment` 对象，由调用方负责释放。搭配 `"notebook"` 时，创建环境需指定 `notebook: true`。省略时自动创建匹配工具集的本地环境，用完后自动释放。 |
| `runDirectory`    | 指定宿主机记录目录，将会话保存为 `session.jsonl`。此时自动创建的本地工作区位于该目录的 `workspace/` 下。省略时沿用环境的记录目录。                                 |
| `onModelSelected` | 可选回调，如 `(model) => console.log(model)`。会话选定模型后收到实际使用的 `"提供商/模型 ID"`。                                                                    |
| `onSessionUsage`  | 可选回调，如 `(usage) => console.log(usage.tokens)`。会话结束时收到模型调用次数 `modelCalls`、工具调用次数 `toolCalls` 和 token 用量 `tokens`。                    |
