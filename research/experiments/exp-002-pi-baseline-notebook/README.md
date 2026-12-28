# EXP-002 · Notebook 单智能体基线

[返回实验索引](../README.md)

记录 pi-baseline 使用 Notebook 工具集时的单智能体表现。

智能体为 `pi-baseline`，工具集为 `notebook`。作答使用 `deepseek/deepseek-flash`，思考等级为 `off`，执行环境为 Docker。DSBench-Analysis 的裁判为 `openai/gpt-6.2-sol`。

## 全量结果

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token | 总 token    |
| ------------------------------------------------- | -------- | ------ | ------------ | ---------- | ----------- |
| [DABench](infiagent-dabench/summary.json)         | 208/257  | 80.93% | 1,318        | 198,653    | 5,508,640   |
| [DSBench-Analysis](dsbench-analysis/summary.json) | 386/466  | 82.83% | 10,226       | 3,004,688  | 441,499,272 |

DABench 的 PASQ 为 83.87%，UASQ 为 84.87%。DSBench-Analysis 的 38 个案例等权准确率为 82.63%。

与 [EXP-001](../exp-001-pi-baseline-general/README.md) 比较单智能体在两套工具下的表现，与 [EXP-004](../exp-004-statigent-exp-notebook/README.md) 比较 Notebook 下的单、双智能体。

## 运行轨迹

| 基准             | 本地轨迹目录                                                                      |
| ---------------- | --------------------------------------------------------------------------------- |
| DABench          | `.cache/runs/infiagent-dabench-pi-baseline-notebook-off-full257-20261222-224431/` |
| DSBench-Analysis | `.cache/runs/dsbench-analysis-pi-baseline-notebook-off-full466-20261225-224302/`  |
