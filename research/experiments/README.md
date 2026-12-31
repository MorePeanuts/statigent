# 正式实验索引

共 7 组实验，覆盖 17 次全量评测和 5,361 份逐题结果。点击实验编号查看配置和运行轨迹位置，点击成绩查看评测汇总。

## DABench 与 DSBench-Analysis

| 实验                                                              | 作答模型                  | 智能体        | 工具集   | DABench                                                                                          | DSBench-Analysis                                                                                |
| ----------------------------------------------------------------- | ------------------------- | ------------- | -------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [EXP-001](exp-001-pi-baseline-general/README.md)                  | `deepseek/deepseek-flash` | pi-baseline   | general  | [213/257（82.88%）](exp-001-pi-baseline-general/infiagent-dabench/summary.json)                  | [373/466（80.04%）](exp-001-pi-baseline-general/dsbench-analysis/summary.json)                  |
| [EXP-002](exp-002-pi-baseline-notebook/README.md)                 | `deepseek/deepseek-flash` | pi-baseline   | notebook | [208/257（80.93%）](exp-002-pi-baseline-notebook/infiagent-dabench/summary.json)                 | [386/466（82.83%）](exp-002-pi-baseline-notebook/dsbench-analysis/summary.json)                 |
| [EXP-003](exp-003-statigent-exp-general/README.md)                | `deepseek/deepseek-flash` | statigent-exp | general  | [224/257（87.16%）](exp-003-statigent-exp-general/infiagent-dabench/summary.json)                | [387/466（83.05%）](exp-003-statigent-exp-general/dsbench-analysis/summary.json)                |
| [EXP-004](exp-004-statigent-exp-notebook/README.md)               | `deepseek/deepseek-flash` | statigent-exp | notebook | [224/257（87.16%）](exp-004-statigent-exp-notebook/infiagent-dabench/summary.json)               | [385/466（82.62%）](exp-004-statigent-exp-notebook/dsbench-analysis/summary.json)               |
| [EXP-005](exp-005-statigent-exp-notebook-gpt-6-luna/README.md)    | `custom/gpt-6-luna`       | statigent-exp | notebook | [225/257（87.55%）](exp-005-statigent-exp-notebook-gpt-6-luna/infiagent-dabench/summary.json)    | [331/466（71.03%）](exp-005-statigent-exp-notebook-gpt-6-luna/dsbench-analysis/summary.json)    |
| [EXP-006](exp-006-statigent-exp-notebook-gpt-6.1-terra/README.md) | `custom/gpt-6.1-terra`    | statigent-exp | notebook | [218/257（84.82%）](exp-006-statigent-exp-notebook-gpt-6.1-terra/infiagent-dabench/summary.json) | [439/466（94.21%）](exp-006-statigent-exp-notebook-gpt-6.1-terra/dsbench-analysis/summary.json) |
| [EXP-007](exp-007-statigent-exp-notebook-qwen4-35b-a3b/README.md) | `bailian/qwen4-35b-a3b`   | statigent-exp | notebook | [217/257（84.44%）](exp-007-statigent-exp-notebook-qwen4-35b-a3b/infiagent-dabench/summary.json) | [391/466（83.91%）](exp-007-statigent-exp-notebook-qwen4-35b-a3b/dsbench-analysis/summary.json) |

## DAComp-DA

目前仅以下三组完成了 DAComp-DA 评测，均使用 `statigent-exp` 双智能体和 `notebook` 工具集。EXP-005 在本基准使用 `openai/gpt-6-luna`，在另外两个基准使用 `custom/gpt-6-luna`。

| 实验                                                              | 作答模型                  | 有效提交 |                                                       平均综合分（满分 100） |
| ----------------------------------------------------------------- | ------------------------- | -------: | ---------------------------------------------------------------------------: |
| [EXP-004](exp-004-statigent-exp-notebook/README.md)               | `deepseek/deepseek-flash` |  100/100 |               [60.19](exp-004-statigent-exp-notebook/dacomp-da/summary.json) |
| [EXP-005](exp-005-statigent-exp-notebook-gpt-6-luna/README.md)    | `openai/gpt-6-luna`       |   98/100 |    [50.49](exp-005-statigent-exp-notebook-gpt-6-luna/dacomp-da/summary.json) |
| [EXP-006](exp-006-statigent-exp-notebook-gpt-6.1-terra/README.md) | `custom/gpt-6.1-terra`    |  100/100 | [60.04](exp-006-statigent-exp-notebook-gpt-6.1-terra/dacomp-da/summary.json) |

## 如何比较

- 固定工具集，比较单智能体与双智能体。General 对应 EXP-001 和 EXP-003，Notebook 对应 EXP-002 和 EXP-004。
- 固定智能体，比较 General 与 Notebook。单智能体对应 EXP-001 和 EXP-002，双智能体对应 EXP-003 和 EXP-004。EXP-004 包含 Notebook 工具及配套提示词调整。
- EXP-001 至 EXP-004 固定作答模型为 `deepseek/deepseek-flash`。EXP-004 至 EXP-007 固定双智能体与 Notebook 工具集，分别使用表中的四款作答模型。

## 评测口径

- 各组作答的思考等级为 `off`，在 Docker 中执行。DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分，DAComp-DA 使用 `custom/gpt-6.2-sol` 评分，裁判推理等级均为 `low`。各轮的并发、重试次数和代码版本可能不同，单次差异不能直接归因于某项改动。

- DABench 按整题全对率（ABQ）计分。PASQ 为每题字段正确率的平均值，UASQ 为全部正确字段占全部字段的比例。DSBench-Analysis 表中使用逐题准确率，案例等权准确率见各组说明。

- DAComp-DA 对 100 题的综合分取平均。每题综合分由细则得分（60%）、可读性（10%）、分析深度（10%）和可视化（20%）加权得到。缺少有效 `final_result.md` 的提交按零分计入平均值。

- 作答总 token 包含缓存读取，按最终计分的作答汇总，不含裁判用量和被替换的失败尝试。所有归档评测均已完成，无待处理题目、运行失败或评分失败。

## 归档与回溯

EXP-001 至 EXP-004 沿用 `exp-<三位编号>-<agent>-<toolset>/<benchmark>/`。从 EXP-005 起，实验目录名在工具集后追加模型 ID，例如 `exp-005-statigent-exp-notebook-gpt-6-luna/`。同一组下各基准分别保留原始 `run.json`、`summary.json` 及每题一份最终 `result.json`。预实验和回放不计入正式评测。

1. 用 `run.json` 的 `tasks` 数组按题目 ID 查找任务。数组中的第 N 项对应 `task-N`，N 从 1 开始。跨实验配对请使用 `taskId`，各轮的任务顺序可能不同。

2. 当 `attempt` 为 1 时读取 `task-N/result.json`。当 `attempt` 为 A 且 A 大于 1 时读取 `retries/task-N/attempt-A/result.json`。补评沿用原作答。EXP-005 的 DSBench-Analysis 已清理失败尝试，按当前计划定位最终作答，累计重试情况见[重试统计](exp-005-statigent-exp-notebook-gpt-6-luna/dsbench-analysis/attempt-history.json)。

3. 各组 README 的“运行轨迹”列出相对于仓库根目录的本地路径。在对应目录下按同一任务序号和尝试编号定位轨迹。单智能体使用 `session.jsonl`，双智能体使用 `sessions/analyst.jsonl`，发起调查时另有 `sessions/investigator.jsonl`。
