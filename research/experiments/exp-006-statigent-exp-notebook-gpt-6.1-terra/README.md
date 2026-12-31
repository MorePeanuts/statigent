# EXP-006 · GPT-6.1-Terra Notebook 双智能体

[返回实验索引](../README.md)

作答模型为 `custom/gpt-6.1-terra`。Analyst 和 Investigator 均使用该模型，思考等级为 `off`。智能体为 `statigent-exp`，工具集为 `notebook`，执行环境为 Docker。DABench 使用内置评分器，DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分，裁判推理等级为 `low`。

## DABench 与 DSBench-Analysis

| 基准与汇总                                        | 答对题数 | 准确率 | 作答模型调用 | 输出 token |   总 token |
| ------------------------------------------------- | -------: | -----: | -----------: | ---------: | ---------: |
| [DABench](infiagent-dabench/summary.json)         |  218/257 | 84.82% |        1,170 |    216,478 |  3,778,270 |
| [DSBench-Analysis](dsbench-analysis/summary.json) |  439/466 | 94.21% |        2,349 |    555,197 | 14,685,703 |

DABench 的 PASQ 为 88.80%，UASQ 为 89.25%。DSBench-Analysis 的 38 个案例等权准确率为 94.86%。

### 运行与重试

两份运行计划记录的 Git 版本均为 `d512194`。上表只统计最终计分的作答，包含缓存读取，不含裁判用量和此前的失败尝试。

Terra 通过 OpenAI Responses API 作答。模型配置启用 `compat.supportsStrictMode`，SDK 对普通工具显式发送 `strict: false`，让模型可以省略可选参数。

DABench 无需重新作答。DSBench-Analysis 有 1 题重新作答，最终采用 [task-118 的第二次作答](dsbench-analysis/retries/task-118/attempt-2/result.json)。首次尝试另记录 33,182 个作答 token。裁判连接中断时复用已有答案补评。

## DAComp-DA

[100 题平均综合分为 60.04 分](dacomp-da/summary.json)（满分 100 分）。细则得分为 41.13，可读性为 58.80，分析深度为 99.60，可视化为 97.60。

运行版本为 `8036d26`，裁判为 `custom/gpt-6.2-sol`，推理等级为 `low`。100 题均有效提交。[dacomp-034](dacomp-da/retries/task-34/attempt-2/result.json) 采用第二次作答，首次尝试另记录 311,694 个作答 token。

| 用途 | 模型调用 | 输出 token |   总 token |
| ---- | -------: | ---------: | ---------: |
| 作答 |    1,649 |    946,413 | 24,258,944 |
| 裁判 |    1,090 |    471,558 | 15,839,364 |

用量按最终计分结果汇总，包含缓存读取。裁判用量只统计有效判定。

## 运行轨迹

| 运行计划                                      | 本地轨迹目录                                                         |
| --------------------------------------------- | -------------------------------------------------------------------- |
| [DABench](infiagent-dabench/run.json)         | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/terra-da/` |
| [DSBench-Analysis](dsbench-analysis/run.json) | `.cache/runs/statigent-notebook-off-3627fcc-20261229-1358/terra-ds/` |
| [DAComp-DA](dacomp-da/run.json)               | `.cache/runs/dacomp-da-8036d26-20261230-1827/terra/`                 |
