# EXP-005 · GPT-6-Luna Notebook 双智能体

[返回实验索引](../README.md)

DABench 和 DSBench-Analysis 使用 `custom/gpt-6-luna` 作答，DAComp-DA 使用 `openai/gpt-6-luna` 作答。每次评测中 Analyst 和 Investigator 使用同一模型，思考等级为 `off`。智能体为 `statigent-exp`，工具集为 `notebook`，执行环境为 Docker。DABench 使用内置评分器，DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分，裁判推理等级为 `low`。

## DABench 与 DSBench-Analysis

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token |   总 token |
| ------------------------------------------------- | -------: | -----: | -----------: | ---------: | ---------: |
| [DABench](infiagent-dabench/summary.json)         |  225/257 | 87.55% |        1,166 |    177,719 |  3,540,906 |
| [DSBench-Analysis](dsbench-analysis/summary.json) |  331/466 | 71.03% |        3,098 |    583,176 | 23,787,758 |

DABench 的 PASQ 为 90.32%，UASQ 为 91.23%。DSBench-Analysis 的 38 个案例等权准确率为 71.10%。

### 运行与重试

两份运行计划记录的 Git 版本均为 `3627fcc`。上表只统计最终计分的作答，包含缓存读取，不含裁判用量和此前的失败尝试。

Luna 通过 OpenAI Responses API 作答。模型配置启用 `compat.supportsStrictMode`，SDK 对普通工具显式发送 `strict: false`，让模型可以省略可选参数。归档只包含修正该配置后运行的批次。

DSBench-Analysis 有 68 题重新作答。前四次尝试后仍有 26 题遭到接口拒绝，后续沿用原配置重试，保留每题首次有效评分，包括错答。单题最多尝试 36 次。清理失败尝试后，每题的最终作答位于 `task-N/result.json`。在 [重试统计](dsbench-analysis/attempt-history.json) 中按题目 ID 查找，`removed` 加 1 为累计作答次数，`recordedTokens` 为已移除尝试记录的 token，合计 33,336,724。未列出的题目只作答一次。

## DAComp-DA

[100 题平均综合分为 50.49 分](dacomp-da/summary.json)（满分 100 分）。细则得分为 35.75，可读性为 32.60，分析深度为 96.20，可视化为 80.80。

运行版本为 `8036d26`，裁判为 `custom/gpt-6.2-sol`，推理等级为 `low`。100 题中有 98 份有效提交。[dacomp-061](dacomp-da/task-61/result.json) 和 [dacomp-073](dacomp-da/task-73/result.json) 缺少有效的 `final_result.md`，均按零分计入平均值。所有题目均只作答一次。

| 用途 | 模型调用 | 输出 token |   总 token |
| ---- | -------: | ---------: | ---------: |
| 作答 |    2,126 |    784,713 | 29,859,620 |
| 裁判 |    1,053 |    459,134 | 14,394,753 |

用量按最终计分结果汇总，包含缓存读取。裁判用量只统计有效判定。

## 运行轨迹

| 运行计划                                      | 本地轨迹目录                                                        |
| --------------------------------------------- | ------------------------------------------------------------------- |
| [DABench](infiagent-dabench/run.json)         | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/luna-da/` |
| [DSBench-Analysis](dsbench-analysis/run.json) | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/luna-ds/` |
| [DAComp-DA](dacomp-da/run.json)               | `.cache/runs/dacomp-da-8036d26-20261230-1827/luna/`                 |
