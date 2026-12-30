# EXP-005 · GPT-6-Luna Notebook 双智能体

[返回实验索引](../README.md)

作答模型为 `custom/gpt-6-luna`。Analyst 和 Investigator 均使用该模型，思考等级为 `off`。智能体为 `statigent-exp`，工具集为 `notebook`，执行环境为 Docker。DABench 使用内置评分器，DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分，裁判推理等级为 `low`。

## 全量结果

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token |   总 token |
| ------------------------------------------------- | -------: | -----: | -----------: | ---------: | ---------: |
| [DABench](infiagent-dabench/summary.json)         |  225/257 | 87.55% |        1,166 |    177,719 |  3,540,906 |
| [DSBench-Analysis](dsbench-analysis/summary.json) |  331/466 | 71.03% |        3,098 |    583,176 | 23,787,758 |

DABench 的 PASQ 为 90.32%，UASQ 为 91.23%。DSBench-Analysis 的 38 个案例等权准确率为 71.10%。

## 运行与重试

两份运行计划记录的 Git 版本均为 `3627fcc`。上表只统计最终计分的作答，包含缓存读取，不含裁判用量和此前的失败尝试。

Luna 通过 OpenAI Responses API 作答。模型配置启用 `compat.supportsStrictMode`，SDK 对普通工具显式发送 `strict: false`，让模型可以省略可选参数。归档只包含修正该配置后运行的批次。

DSBench-Analysis 有 68 题重新作答。前四次尝试后仍有 26 题遭到接口拒绝，后续沿用原配置重试，保留每题首次有效评分，包括错答。单题最多尝试 36 次。清理失败尝试后，每题的最终作答位于 `task-N/result.json`。在 [重试统计](dsbench-analysis/attempt-history.json) 中按题目 ID 查找，`removed` 加 1 为累计作答次数，`recordedTokens` 为已移除尝试记录的 token，合计 33,336,724。未列出的题目只作答一次。

## 运行轨迹

| 运行计划                                      | 本地轨迹目录                                                        |
| --------------------------------------------- | ------------------------------------------------------------------- |
| [DABench](infiagent-dabench/run.json)         | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/luna-da/` |
| [DSBench-Analysis](dsbench-analysis/run.json) | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/luna-ds/` |
