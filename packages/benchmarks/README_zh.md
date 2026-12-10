# 评测集

## InfiAgent-DABench

InfiAgent-DABench 评估智能体根据真实 CSV 数据回答分析问题的能力。每道题给出一张数据表、一个问题、计算约束，以及答案的字段名和格式要求。任务涵盖描述性统计、分布与相关性分析、异常值检测、数据预处理、特征工程和机器学习。例如，第 `0` 题要求计算乘客的平均票价，并将结果四舍五入到小数点后两位。[原仓库](https://github.com/InfiAgent/InfiAgent) · [论文（Hu 等，ICML 2024）](https://proceedings.mlr.press/v235/hu24s.html)

### 数据规模

论文中的完整 DAEval 数据集包含 **603 道题，涉及 124 个 CSV 文件**。Statigent 使用固定版本的公开开发集，包含 **257 道题，涉及 52 个 CSV 文件**。一道题可能要求给出多个答案；按每题的字段名去重后，开发集共有 **456 个评分字段**。[论文数据说明](https://proceedings.mlr.press/v235/hu24s.html) · [当前采用的开发集版本](https://github.com/InfiAgent/InfiAgent/tree/3d6c4a70198e0a41fadf539f5b43c88b8c1a2d9c/examples/DA-Agent/data)

开发集的 7 类分析方法可以组合在同一道题中，参见[五道典型题目及参考回答](examples/infiagent-dabench.md)。

### 评分方式

上游评测流程使用模型整理答案格式。Statigent 要求智能体按题面指定的格式作答，直接从最终回复中提取 `@mean_fare[34.65]` 这样的字段，字段之外的说明文字不参与评分。文本与参考值完全一致，或数值的绝对误差严格小于 `1e-6`，该字段即判为正确；缺失字段按错误计。[评分实现](src/adapters/infiagent-dabench/score.ts)

| 指标          | 计算方式                                                                     |
| ------------- | ---------------------------------------------------------------------------- |
| `abq`         | 所有字段均正确的题数除以已评分题数。                                         |
| `pasq`        | 先计算每道已评分题的字段正确率，再对各题取平均。每道题权重相同。             |
| `uasq`        | 已评分题中答对的字段总数除以这些题的预期字段总数。每个字段权重相同。         |
| `successRate` | 所有字段均正确的题数除以本次选中的总题数。执行失败或评分失败的题也计入分母。 |

部分建模题未指定随机种子或数据划分方式，即使分析方法合理，结果也可能与公开参考值不同。Statigent 对这些题沿用相同的数值容差。

## DSBench Analysis

使用 `statigent eval prepare dsbench-analysis` 准备数据，通过 `datasets.get("dsbench-analysis").open(cacheDir)` 打开适配器，再调用 `loadTasks()`。本轮支持数据准备和任务加载，评分尚待接入。[固定版本数据](https://huggingface.co/datasets/liqiang888/DSBench/tree/1196d6553ec200e1262841efc89cda5954ffe89f/data_analysis)

清单中的 38 个案例展开为 466 道题。任务 ID 保留案例编号和原始小题名，例如 `00000001/question6`。题面包含原始案例背景、小题和当前案例的公开附件路径。案例 36 和 37 的背景文件为空。附件清单包含 28 个 Excel 工作簿和 5 张 JPG 配图，保留 XLSB 原格式。参考答案按上游顺序逐题配对，并保留数字、字符串或对象类型。原始发布包中的额外案例、解题笔记本、派生数据和解答工作簿不进入任务工作区。
