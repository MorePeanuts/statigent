# EXP-003 · General 双智能体

[返回实验索引](../README.md)

Analyst 负责分析问题、委托调查和独立核验候选值，Investigator 使用通用文件工具和 Bash 获取数据证据。

智能体为 `statigent-exp`，工具集为 `general`。作答使用 `deepseek/deepseek-flash`，思考等级为 `off`，执行环境为 Docker。DSBench-Analysis 的裁判为 `openai/gpt-6.2-sol`。

## 全量结果

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token | 总 token    |
| ------------------------------------------------- | -------- | ------ | ------------ | ---------- | ----------- |
| [DABench](infiagent-dabench/summary.json)         | 224/257  | 87.16% | 1,646        | 377,876    | 7,301,039   |
| [DSBench-Analysis](dsbench-analysis/summary.json) | 387/466  | 83.05% | 13,303       | 5,776,247  | 857,285,971 |

DABench 的 PASQ 为 90.32%，UASQ 为 90.35%。DSBench-Analysis 的 38 个案例等权准确率为 83.92%。

与 General 单智能体 [EXP-001](../exp-001-pi-baseline-general/README.md) 相比，DABench 和 DSBench-Analysis 分别多答对 11 题和 14 题。双智能体的工具集对照见 [EXP-004](../exp-004-statigent-exp-notebook/README.md)。

## 运行轨迹

| 基准             | 本地轨迹目录                                      |
| ---------------- | ------------------------------------------------- |
| DABench          | `.cache/runs/statigent-review-20261227-2136/da2/` |
| DSBench-Analysis | `.cache/runs/statigent-review-20261227-2136/ds1/` |
