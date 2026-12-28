# EXP-001 · General 单智能体基线

[返回实验索引](../README.md)

记录 pi-baseline 使用通用文件工具和 Bash 时的单智能体表现。

智能体为 `pi-baseline`，工具集为 `general`。作答使用 `deepseek/deepseek-flash`，思考等级为 `off`，执行环境为 Docker。DSBench-Analysis 的裁判为 `openai/gpt-6.2-sol`。

## 全量结果

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token | 总 token    |
| ------------------------------------------------- | -------- | ------ | ------------ | ---------- | ----------- |
| [DABench](infiagent-dabench/summary.json)         | 213/257  | 82.88% | 937          | 134,322    | 3,484,374   |
| [DSBench-Analysis](dsbench-analysis/summary.json) | 373/466  | 80.04% | 10,708       | 4,037,113  | 622,870,940 |

DABench 的 PASQ 为 86.25%，UASQ 为 85.53%。DSBench-Analysis 的 38 个案例等权准确率为 81.38%。

与 [EXP-002](../exp-002-pi-baseline-notebook/README.md) 比较单智能体在两套工具下的表现，与 [EXP-003](../exp-003-statigent-exp-general/README.md) 比较 General 下的单、双智能体。

## 运行轨迹

| 基准             | 本地轨迹目录                                                                     |
| ---------------- | -------------------------------------------------------------------------------- |
| DABench          | `.cache/runs/infiagent-dabench-pi-baseline-general-off-full257-20261222-220300/` |
| DSBench-Analysis | `.cache/runs/dsbench-analysis-pi-baseline-general-off-full466-20261225-224230/`  |
