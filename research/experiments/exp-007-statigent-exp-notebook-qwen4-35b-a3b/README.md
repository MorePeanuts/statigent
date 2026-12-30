# EXP-007 · Qwen4-35B-A3B Notebook 双智能体

[返回实验索引](../README.md)

作答模型为 `bailian/qwen4-35b-a3b`。Analyst 和 Investigator 均使用该模型，思考等级为 `off`。智能体为 `statigent-exp`，工具集为 `notebook`，执行环境为 Docker。DABench 使用内置评分器，DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分，裁判推理等级为 `low`。

## 全量结果

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token |    总 token |
| ------------------------------------------------- | -------: | -----: | -----------: | ---------: | ----------: |
| [DABench](infiagent-dabench/summary.json)         |  217/257 | 84.44% |        2,145 |    475,863 |  12,346,863 |
| [DSBench-Analysis](dsbench-analysis/summary.json) |  391/466 | 83.91% |        9,251 |  5,412,097 | 398,640,315 |

DABench 的 PASQ 为 87.27%，UASQ 为 87.28%。DSBench-Analysis 的 38 个案例等权准确率为 85.70%。

## 运行与重试

两份运行计划记录的 Git 版本均为 `d512194`。上表只统计最终计分的作答，包含缓存读取，不含裁判用量和此前的失败尝试。

DABench 有 4 题重新作答，DSBench-Analysis 有 11 题重新作答。两组未采用的尝试分别记录了 33,373,009 和 200,171,428 个作答 token，均未计入上表。

DABench 的 `task-29` 和 DSBench-Analysis 的 `task-12`、`task-386` 出现长时间重复问答或计算。中断进程后，CLI 从断点恢复，重新运行当时尚未完成的题目。另有部分题目在 Jupyter 中断后恢复。DSBench-Analysis 恢复阶段使用临时脚本检测连续 60 次完全重复的周期性输出，日志未记录该检查触发。裁判连接中断时复用已有答案补评。

## 运行轨迹

| 运行计划                                      | 本地轨迹目录                                                        |
| --------------------------------------------- | ------------------------------------------------------------------- |
| [DABench](infiagent-dabench/run.json)         | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/qwen-da/` |
| [DSBench-Analysis](dsbench-analysis/run.json) | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/qwen-ds/` |
