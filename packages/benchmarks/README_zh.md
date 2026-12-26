# 评测集

## InfiAgent-DABench

InfiAgent-DABench 评估智能体根据真实 CSV 数据回答分析问题的能力。每道题给出一张数据表、一个问题、计算约束，以及答案的字段名和格式要求。任务涵盖描述性统计、分布与相关性分析、异常值检测、数据预处理、特征工程和机器学习。例如，第 `0` 题要求计算乘客的平均票价，并将结果四舍五入到小数点后两位。[原仓库](https://github.com/InfiAgent/InfiAgent) · [论文（Hu 等，ICML 2024）](https://proceedings.mlr.press/v235/hu24s.html)

### 数据规模

论文中的完整 DAEval 数据集包含 **603 道题，涉及 124 个 CSV 文件**。Statigent 使用固定版本的公开开发集，包含 **257 道题，涉及 52 个 CSV 文件**。一道题可能要求给出多个答案；按每题的字段名去重后，开发集共有 **456 个评分字段**。[论文数据说明](https://proceedings.mlr.press/v235/hu24s.html) · [当前采用的开发集版本](https://github.com/InfiAgent/InfiAgent/tree/3d6c4a70198e0a41fadf539f5b43c88b8c1a2d9c/examples/DA-Agent/data)

开发集的 7 类分析方法可以组合在同一道题中，参见[五道典型题目及参考回答](examples/infiagent-dabench.md)。

> 原始数据中的 `beauty and the labor market.csv` 和 `gapminder_cleaned.csv` 仅用 CR 分行，导致 `head` 预览时读入整张表。Statigent 在准备数据时将这两份文件的换行符转换为 LF，表格内容保持不变。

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

DSBench Analysis 评估智能体根据案例材料回答数据分析问题的能力。题目选自 ModelOff 财务建模竞赛，以选择题或填空题的形式给出，部分题目附有 Excel 工作簿或配图。任务包括现金流预测、分组统计和概率计算等。例如，第 `00000032/question2` 题要求根据工作簿中的用电记录，计算二月份平均每小时的用电量。[原仓库](https://github.com/LiqiangJing/DSBench) · [论文（Jing 等，ICLR 2025）](https://proceedings.iclr.cc/paper_files/paper/2025/hash/50e9ad960ae78b741a6b4fea533f2eaf-Abstract-Conference.html)

### 数据规模

Statigent 使用固定版本的全部 **38 个案例、466 道小题**，每个案例包含 3 至 50 道题。部分案例仅提供文字，其他案例还需结合工作簿或配图作答。适配器共提供 **28 个 Excel 工作簿和 5 张配图**。[当前采用的数据版本](https://huggingface.co/datasets/liqiang888/DSBench/tree/1196d6553ec200e1262841efc89cda5954ffe89f/data_analysis) · [案例附件清单](src/adapters/dsbench-analysis/attachments.json)

参见[选举计票、工厂估值和单词棋盘三个案例](examples/dsbench-analysis.md)，了解同一份材料如何用于不同小题，以及选择题、数值填空和多项填空各自要求怎样的回答。

> Statigent 在准备数据时修正了案例 01、26、28 背景中的题号引用，并为依赖前题的 6 道小题（02/15、26/7～9、26/11、30/7）补充了前题原文。每道题都明确要求智能体按相关条件只回答当前小题，背景和前题中的其他任务及交付要求仅供理解题意。智能体看不到前题的作答记录和参考答案。

### 评分方式

每道小题独立作答。裁判模型读取题面、参考答案和智能体的最终回答，判断回答是否明确给出了与参考答案语义一致的结果。对于选择题，裁判会结合题面解释选项字母及其对应的值；对于包含多项要求的题目，所有部分都答对才计为正确。[上游判题脚本](https://github.com/LiqiangJing/DSBench/blob/main/data_analysis/compute_answer.py) · [评分实现](src/adapters/dsbench-analysis/score.ts)

| 指标                  | 计算方式                                                                           |
| --------------------- | ---------------------------------------------------------------------------------- |
| `taskAccuracy`        | 答对的小题数除以本次选中的小题总数，每道小题权重相同。                             |
| `competitionAccuracy` | 先计算每个案例中选中小题的正确率，再对本次涉及的案例取算术平均，每个案例权重相同。 |

两项指标都将运行失败或评分失败的小题计入分母。汇总单独列出这两类失败的题数，补评后重新计算正确率。

## DSBench Modeling

DSBench Modeling 包含 **74 场 Kaggle 竞赛**，每场竞赛是一道独立任务。作者将原训练集按 8∶2 重新划分，保留测试标签用于离线评分。例如，`titanic` 提供 712 条训练记录，要求智能体预测另外 179 名乘客是否生还。[数据集](https://huggingface.co/datasets/liqiang888/DSBench/tree/1196d6553ec200e1262841efc89cda5954ffe89f/data_modeling)

参见[乘客生还、单车需求和酶底物分类三个竞赛示例](examples/dsbench-modeling.md)，了解如何根据当前测试集和提交样例生成预测文件。

### 评分方式

智能体读取题面、训练集、测试集和原始提交样例。样例仅提供列名和列顺序。预测文件 `submission.csv` 必须覆盖当前测试集的每一行，保留原始标识符和行序。评分器使用隐藏标签，按各竞赛指定的指标计算原始分数。比如 Titanic 使用准确率，共享单车需求预测使用均方根对数误差。[逐题配置](src/adapters/dsbench-modeling/scores.json) · [官方评分脚本](https://github.com/LiqiangJing/DSBench/tree/ba786096137a5108af11c016ad3f09cdb97beefd/data_modeling/evaluation)

| 指标              | 计算方式                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `taskSuccessRate` | 成功生成可评分预测文件的任务数除以全部选中任务数。                                                                   |
| `rpg`             | 每题按 `max(0, (score - baseline) / (gt - baseline))` 归一化，再对全部选中任务取平均。基线和 GT 取自官方发布的分数。 |

缺少提交文件、表头或行数错误、标识符与行序不匹配等情况计入 `invalidSubmissions`，该题得零分。有效提交即使未超过基线也算完成。常量预测导致相关系数未定义时，该题算完成，原始分数记为 `null`，RPG 记为零。运行失败和评分故障分别统计，均按零分计入汇总，可用 `resume` 恢复。[官方汇总实现](https://github.com/LiqiangJing/DSBench/blob/ba786096137a5108af11c016ad3f09cdb97beefd/data_modeling/show_result.py)

## DAComp-DA

DAComp-DA 评估智能体根据业务问题独立开展分析、撰写报告的能力。每道题提供一个 SQLite 数据库，智能体自行选择分析方法和图表，用数据解释发现并回答问题。任务涉及零售、金融、物流、人力资源、医疗健康和产品运营等领域。例如，`dacomp-006` 只问华南地区的月利润为什么不稳定，智能体需要从运单记录中找出可能的影响因素，说明哪些因素最能解释波动。[原仓库](https://github.com/ByteDance-Seed/DAComp) · [论文（Lei 等，ICLR 2026）](https://arxiv.org/abs/2512.04324)

### 数据规模

DAComp 的 210 道题中有 110 道数据工程题和 100 道数据分析题。Statigent 采用英文数据分析集的全部 **100 道题、100 个 SQLite 文件**，连同题目清单共约 **6.13 GB**。论文统计每题平均涉及 3.9 张表、84.7 个字段。[当前采用的数据版本](https://huggingface.co/datasets/DAComp/dacomp-da/tree/2cc22149cdfe16cec41851ccae791c2d2c873bb3) · [文件校验清单](src/adapters/dacomp-da/manifest.json)

运行 `pnpm statigent eval prepare dacomp-da` 下载题目和数据库。文件按题分开存放，最大的 `dacomp-061.sqlite` 约 3.52 GB。下载中断后可重跑同一命令续传。

同一命令会把[英文评分材料](https://huggingface.co/datasets/DAComp/dacomp-da-eval/tree/30e915f58df21bd982b29814074c323f19fbe2d9)下载到版本目录下的 `evaluation/`。其中有 100 份评分细则、100 份分值配置、500 份参考报告和 1,228 张图表，约 240 MB。它们只供评分使用。已下载任务数据的用户重跑命令即可补齐。运行 `pnpm statigent eval status` 可检查缓存，完整数据集共 2,029 个文件。

将 `prepare` 输出的版本目录传给 `createDACompDA(datasetDir)`，调用 `loadTasks()` 即可按题目清单的顺序加载任务。适配器保留英文原题，每题只向工作区提供对应的 `data/<题号>.sqlite`。数据已经过处理，智能体应直接分析，不得再次清洗。

英文报告保存为 `final_result.md`，用 Markdown 相对路径引用报告目录或其子目录中的 PNG 图表，例如 `![Monthly profit](charts/profit.png)`。图表中的所有文字均须使用英文。每张图旁用一至两句话说明关键发现及其如何支持业务结论。参见[利润归因、灰度实验、营销预算和续约风险四道题](examples/dacomp-da.md)。

### 评分方式

三类判定共用一个支持图像输入的 `--judge-model`。每题按专属细则评一次，与同题的五份参考报告各做一次文本比较和一次图表比较。有图时通常调用裁判 11 次，无图时只需 6 次。三类判定沿用[官方英文提示词](https://github.com/ByteDance-Seed/DAComp/blob/027ccaf20f0d3743d9291fd575d9bc785a5fe3db/dacomp-da/evaluation_suite/core/prompts.py)的评价标准，输入材料以结构化字段传递，裁判通过 `submit_verdict` 返回分数和理由。[裁判实现](src/adapters/dacomp-da/judges) · [评分实现](src/adapters/dacomp-da/score.ts)

| 评分内容               | 评测方法                                                                                                                     | 总分权重 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------: |
| 完整性、准确性、洞察力 | 裁判结合报告和可见的分析过程选择匹配的分析方法。细则总分除以 `metadata.json` 中的该题满分，上限为 100%。缺少轨迹时使用报告。 | 合计 60% |
| 可读性                 | 比较报告的结构、表述和信息组织。                                                                                             |      10% |
| 分析深度               | 比较方法选择、证据和结论的说服力。                                                                                           |      10% |
| 可视化质量             | 结合报告和实际图表进行比较。缺图时该项为零。                                                                                 |      20% |

后三项采用单向比较（GSB），候选报告在前，参考报告在后。裁判综合各子项，直接给出每个维度的整数总分（候选相对参考，−10 至 +10）。大于 3 算胜，小于 −3 算负，其余算平。每项用胜出次数减去落败次数，再除以 5，负值按零计。换算为百分制后加权得到单题 `score`。[官方评测说明](https://github.com/ByteDance-Seed/DAComp/blob/main/dacomp-da/evaluation_suite/README.md) · [上游汇总实现](https://github.com/ByteDance-Seed/DAComp/blob/main/dacomp-da/evaluation_suite/core/rubric_scoring.py)

> 官方细则评分优先使用轨迹，缺失时使用报告。Statigent 同时提供原题、可见轨迹和最终报告，按裁判返回的叶子项累加分数。部分题目的细则与 `metadata.json` 满分不一致（如 `dacomp-006`），仍以元数据为准。单向比较可能受报告顺序影响，差值落在同一胜平负区间时，汇总分也无法体现差异。

> 评分器按报告中的引用顺序读取 PNG 文件，按规范化的相对路径去重，跳过失效链接、外部链接、绝对路径、含 `..` 的路径及符号链接。作答图和参考图采用相同规则。最长边超过 4096 像素时，仅将发给裁判的副本等比例缩小至最长边 4096 像素，原文件保持不变。为限制解码内存，超过 4000 万像素的图片会触发评分错误。

汇总时，`score` 是所有已评分题目的平均分。六个维度分别取平均，满分为零的维度在该题记为 `null` 并从该维度的均值中排除。Statigent 将缺失或空白报告计入 `invalidSubmissions`，按零分参与汇总。运行或评分失败的题分别计入 `runFailures` 和 `gradeFailures`，补评前不计入均值，并标记 `provisional`。
