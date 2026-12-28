# 正式实验索引

共 4 组实验，覆盖 8 次全量评测和 2,892 份最终作答。点击实验编号查看配置、对照实验和运行轨迹位置，点击成绩查看评测汇总。

| 实验                                                | 智能体        | 工具集   | DABench                                                                            | DSBench-Analysis                                                                  |
| --------------------------------------------------- | ------------- | -------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [EXP-001](exp-001-pi-baseline-general/README.md)    | pi-baseline   | general  | [213/257（82.88%）](exp-001-pi-baseline-general/infiagent-dabench/summary.json)    | [373/466（80.04%）](exp-001-pi-baseline-general/dsbench-analysis/summary.json)    |
| [EXP-002](exp-002-pi-baseline-notebook/README.md)   | pi-baseline   | notebook | [208/257（80.93%）](exp-002-pi-baseline-notebook/infiagent-dabench/summary.json)   | [386/466（82.83%）](exp-002-pi-baseline-notebook/dsbench-analysis/summary.json)   |
| [EXP-003](exp-003-statigent-exp-general/README.md)  | statigent-exp | general  | [224/257（87.16%）](exp-003-statigent-exp-general/infiagent-dabench/summary.json)  | [387/466（83.05%）](exp-003-statigent-exp-general/dsbench-analysis/summary.json)  |
| [EXP-004](exp-004-statigent-exp-notebook/README.md) | statigent-exp | notebook | [224/257（87.16%）](exp-004-statigent-exp-notebook/infiagent-dabench/summary.json) | [385/466（82.62%）](exp-004-statigent-exp-notebook/dsbench-analysis/summary.json) |

## 如何比较

- 固定工具集，比较单智能体与双智能体。General 对应 EXP-001 和 EXP-003，Notebook 对应 EXP-002 和 EXP-004。
- 固定智能体，比较 General 与 Notebook。单智能体对应 EXP-001 和 EXP-002，双智能体对应 EXP-003 和 EXP-004。EXP-004 包含 Notebook 工具及配套提示词调整。
- 各轮均使用 `deepseek/deepseek-flash`，思考等级为 `off`，在 Docker 中执行。DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分。各轮的并发和代码版本可能不同，单次差异不能直接归因于某项改动。

- DABench 按整题全对率（ABQ）计分。PASQ 为每题字段正确率的平均值，UASQ 为全部正确字段占全部字段的比例。DSBench-Analysis 表中使用逐题准确率，案例等权准确率见各组说明。

- 总 token 包含缓存读取，按最终计分的作答汇总，不含裁判用量和被替换的失败尝试。所有归档评测均已完成，无待处理题目、运行失败或评分失败。

## 归档与回溯

目录按 `exp-<三位编号>-<agent>-<toolset>/<benchmark>/` 组织。同一组下各基准分别保留原始 `run.json`、`summary.json` 及每题一份最终 `result.json`。预实验和回放不计入正式评测。

1. 用 `run.json` 的 `tasks` 数组按题目 ID 查找任务。数组中的第 N 项对应 `task-N`，N 从 1 开始。跨实验配对请使用 `taskId`，各轮的任务顺序可能不同。

2. 当 `attempt` 为 1 时读取 `task-N/result.json`。当 `attempt` 为 A 且 A 大于 1 时读取 `retries/task-N/attempt-A/result.json`。补评沿用原作答，重新作答按运行计划记录的尝试编号取值。

3. 各组 README 的“运行轨迹”列出相对于仓库根目录的本地路径。在对应目录下按同一任务序号和尝试编号定位轨迹。单智能体使用 `session.jsonl`，双智能体使用 `sessions/analyst.jsonl`，发起调查时另有 `sessions/investigator.jsonl`。
