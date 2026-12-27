# statigent-exp

`statigent-exp` 是一个面向数据分析任务的双智能体。Analyst 根据用户问题决定需要哪些证据，Investigator 查看数据、执行计算并返回调查结果。Analyst 据此决定是否继续调查，最后向用户交付回答或报告。

## 架构与设计

```mermaid
flowchart TD
    task["分析任务"] --> analyst["Analyst · 分析与决策"]
    analyst <-->|calculate| calc["独立数值核验"]
    analyst -->|调用 investigate| investigator["Investigator · 数据调查"]
    investigator -->|本轮调查结果与文件路径| analyst
    investigator --> tools{"本次任务的调查工具集"}
    tools --> general["通用工具 · 文件与 Bash"]
    tools --> notebook["Notebook 工具 · Jupyter 单元格"]
    general --> workspace["共享工作区 · 本地或 Docker"]
    notebook --> workspace
    workspace -->|工具返回数据、计算结果或错误| investigator
    analyst <-->|读取材料、查看图表、撰写报告| workspace
    analyst -->|完成分析| answer["最终回答"]
```

两个角色使用相同的模型和推理等级，各自在独立的 pi 会话中运行 ReAct 循环。Analyst 通过 `investigate({ request })` 逐次发起调查。第一次请求附带用户原题，后续请求沿用同一调查会话。Investigator 的代码、原始输出和调试过程留在自己的会话中。Analyst 读取本轮回复后，可以用 `read` 查看工作区中的表格和图片，用 `write` 和 `edit` 撰写报告。

Analyst 可调用 `calculate({ expression })` 核对已知数字，例如 `abs([12, 13] - 12.82)` 返回 `[0.82, 0.18]`。支持十进制算术、标量比较、一维数组、统计函数和 ISO 日期。换行或分号分隔局部赋值，返回最后一个表达式。运算精度为 40 位有效数字，默认按半入舍入。每次最多 4096 个字符、每个数组最多 128 项。计算不访问文件、不执行脚本，变量仅在本次调用中有效。

切换工具集只影响 Investigator。使用通用工具时，它可以编写和运行脚本，通过文件复用中间结果。使用 Notebook 工具时，它可以跨调查复用同一内核中的变量和函数。两套工具均支持本地和 Docker 后端。

## 快速使用

在仓库根目录运行 `pnpm build` 后，从依赖本包的工作区项目中调用 `runAnalysis(task, options?)`。第一个参数是必填的任务描述字符串，可以用相对路径引用工作区中的数据文件。第二个参数是可选配置对象。调用成功后，`await` 得到 Analyst 的最终回答文本。仅交付文件时，回答可以是空字符串。

```ts
import { runAnalysis } from "statigent-exp";

const answer = await runAnalysis(
  "三个月的订单量依次为 120、105、138。请用 Python 计算两次环比变化率，保留两位小数。",
  { model: "deepseek/deepseek-flash", toolset: "notebook" },
);
console.log(answer);
```

| 配置项                     | 填写方式与默认行为                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `model`                    | 填 `"提供商/模型 ID"`，如上例，也可传入 pi SDK 的模型对象。省略时使用项目配置的默认模型。                                                |
| `thinkingLevel`            | 填模型支持的 pi 推理等级，例如 `"high"`。省略时使用 SDK 的默认选择。                                                                     |
| `toolset`                  | `"general"` 使用文件和 Bash 工具（默认），`"notebook"` 使用 Jupyter 单元格工具。                                                         |
| `analystSystemPrompt`      | 替换 Analyst 的完整系统提示词。省略时使用默认分析指引。                                                                                  |
| `investigatorSystemPrompt` | 替换 Investigator 的完整系统提示词。省略时使用与工具集配套的调查指引。                                                                   |
| `environment`              | 传入已创建的 `TaskEnvironment`，由调用方释放。使用 `"notebook"` 时，创建环境需指定 `notebook: true`。省略时自动创建并释放本地环境。      |
| `runDirectory`             | 指定宿主机上的运行目录，用于保存会话记录。省略时两个会话仅保存在内存中。                                                                 |
| `signal`                   | 传入 `AbortSignal`，可取消整个任务。                                                                                                     |
| `onModelSelected`          | 可选回调，收到两个角色实际使用的 `"提供商/模型 ID"`。                                                                                    |
| `onRoleUsage`              | 可选回调 `(roles, investigations) => void`，分别提供 `roles.analyst`、`roles.investigator` 的用量以及实际发起的调查次数。                |
| `onSessionUsage`           | 可选回调，收到两个会话合计的模型调用次数 `modelCalls`、工具调用次数 `toolCalls` 和 token 用量 `tokens`。工具调用次数包含 `investigate`。 |

指定 `runDirectory` 后，pi 在会话收到消息时写入 `sessions/analyst.jsonl` 或 `sessions/investigator.jsonl`。每次运行都要新建 `sessions/`，以免载入旧任务的历史。自动创建的本地环境将文件保存在运行目录的 `workspace/` 下。省略运行目录时，临时工作区会在任务结束后清理。传入已有环境时，产物仍保存在该环境的工作区中。

数据不足时，Investigator 可以在回复中说明局限。调查会话报错、未返回文本或 Notebook 内核无法恢复时，整个任务失败。模型和本地 Python 环境的准备方式见 [CLI 指南](../../apps/cli/README_zh.md)。

## 查看协作过程

指定 `runDirectory` 后，可用同一个目录回放已完成的任务。每轮调查在 Investigator 会话中有一对自定义条目，记录序号和 Analyst 发起调用时的 `toolCallId`。结束条目还记录完成状态与本轮用量。这些条目不会进入模型上下文。

```ts
import { readCollaboration, readTrajectory } from "statigent-exp";

const timeline = await readCollaboration(directory);
for (const event of timeline) {
  if (event.type !== "investigation") continue;
  console.log(event.index, event.request, event.entries, event.response);
  console.log(event.usage);
}

const trajectory = await readTrajectory(directory);
```

`readCollaboration` 按 Analyst 会话顺序保留公开文本和工具交互。成功的 `investigate` 工具结果对应一条 `investigation`，其中 `entries` 是本轮 Investigator 的公开计算过程，`response` 是交给 Analyst 的回复。

`readTrajectory` 将各轮计算过程放在对应的工具结果之前，每条调查回复仅保留一次。评分轨迹沿用基线的公开内容范围，省略系统消息、用户消息、内部推理和标记。没有发起调查时只需 Analyst 会话。已成功调用调查但缺少对应记录、标记未闭合或回复不一致时，读取会报错。排查失败任务时可直接查看两个原始文件。

## 运行评测

从仓库根目录运行以下命令。环境准备、模型配置、其他评测集和断点恢复见 [CLI 指南](../../apps/cli/README_zh.md)。

```sh
pnpm statigent eval run --agent statigent-exp --benchmark infiagent-dabench --task-id 0 --toolset notebook
```
