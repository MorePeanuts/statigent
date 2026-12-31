# EXP-004 · Notebook 双智能体

[返回实验索引](../README.md)

Analyst 负责分析问题和独立核验，Investigator 在 Notebook 中复用内核状态，支持整格替换和局部编辑。每累计 20 次新增或编辑单元格，系统会提醒 Investigator 核对调查进展。

智能体为 `statigent-exp`，工具集为 `notebook`。作答使用 `deepseek/deepseek-flash`，思考等级为 `off`，执行环境为 Docker。DSBench-Analysis 的裁判为 `openai/gpt-6.2-sol`。

## DABench 与 DSBench-Analysis

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token | 总 token    |
| ------------------------------------------------- | -------- | ------ | ------------ | ---------- | ----------- |
| [DABench](infiagent-dabench/summary.json)         | 224/257  | 87.16% | 1,671        | 428,318    | 7,689,314   |
| [DSBench-Analysis](dsbench-analysis/summary.json) | 385/466  | 82.62% | 11,438       | 4,273,908  | 613,093,511 |

DABench 的 PASQ 为 89.93%，UASQ 为 90.79%。DSBench-Analysis 的 38 个案例等权准确率为 82.90%。

与 Notebook 单智能体 [EXP-002](../exp-002-pi-baseline-notebook/README.md) 相比，DABench 多答对 16 题，DSBench-Analysis 少答对 1 题。

与 General 双智能体 [EXP-003](../exp-003-statigent-exp-general/README.md) 相比，DABench 答对题数持平，总 token 增加 5.32%。DSBench-Analysis 少答对 2 题，总 token 减少 28.48%。

## DAComp-DA

[100 题平均综合分为 60.19 分](dacomp-da/summary.json)（满分 100 分）。细则得分为 48.12，可读性为 25.80，分析深度为 97.80，可视化为 94.80。

运行版本为 `8036d26`，裁判为 `custom/gpt-6.2-sol`，推理等级为 `low`。100 题均有效提交。[dacomp-055](dacomp-da/retries/task-55/attempt-2/result.json) 在中断后重新作答，首次尝试另记录 35,593 个作答 token。

| 用途 | 模型调用 | 输出 token |    总 token |
| ---- | -------: | ---------: | ----------: |
| 作答 |    8,470 |  4,861,805 | 404,665,087 |
| 裁判 |    1,085 |    524,034 |  30,930,840 |

用量按最终计分结果汇总，包含缓存读取。裁判用量只统计有效判定。

## 运行轨迹

| 运行计划                                      | 本地轨迹目录                                            |
| --------------------------------------------- | ------------------------------------------------------- |
| [DABench](infiagent-dabench/run.json)         | `.cache/runs/statigent-notebook-tune-20261228-1329/da/` |
| [DSBench-Analysis](dsbench-analysis/run.json) | `.cache/runs/statigent-notebook-tune-20261228-1329/ds/` |
| [DAComp-DA](dacomp-da/run.json)               | `.cache/runs/dacomp-da-8036d26-20261230-1827/deepseek/` |
