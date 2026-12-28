# 数据分析智能体的准确率与 token 消耗

[实验索引](../experiments/README.md) · [主结果表](tables/main-results.csv) · [逐题对照](tables/paired-tasks.csv) · [复现方法](#复现方法)

本次对比覆盖 4 组配置、8 次全量评测。DABench 有 257 题，DSBench-Analysis 有 466 题。每道题在 4 组配置中各计一次，共 2,892 份作答。

- **双智能体整体答对更多题。** 固定工具集比较，四项对照中三项提升。按作答数加权，准确率从 81.60% 升至 84.37%，提高 2.77 个百分点。唯一回落出现在 DSBench-Analysis 的 Notebook 组，少答对 1 题。
- **双智能体使用 Notebook 后，DSBench-Analysis 总 token 减少 28.48%，少答对 2 题。** DABench 答对题数相同，总 token 增加 5.32%。
- **节省主要来自高消耗题。** DSBench-Analysis 用量最高的 47 题贡献了 85.14% 的净节省量。这部分题中 Notebook 少答对 4 题，其余 419 题多答对 2 题。

## 全量结果

每个基准内按列加粗最高分。DABench 的 ABQ 要求整题全部字段正确。PASQ 先算每题的字段正确率，再对题目取平均。UASQ 把所有字段放在一起计算正确率，因此字段多的题权重更大。

DSBench-Analysis 沿用[原论文第 2.1.2 节](https://proceedings.iclr.cc/paper_files/paper/2025/file/50e9ad960ae78b741a6b4fea533f2eaf-Paper-Conference.pdf)的指标定义。TLAcc（Task-level Accuracy）按 466 道题计算答对比例，CLAcc（Competition-level Accuracy）先分别计算 38 场比赛的答对比例，再取算术平均。差值按未舍入的数据计算。

| 实验    | 架构     | 工具集   | DABench ABQ | DABench PASQ | DABench UASQ | DSBench TLAcc | DSBench CLAcc |
| ------- | -------- | -------- | ----------: | -----------: | -----------: | ------------: | ------------: |
| EXP-001 | 单智能体 | General  |      82.88% |       86.25% |       85.53% |        80.04% |        81.38% |
| EXP-002 | 单智能体 | Notebook |      80.93% |       83.87% |       84.87% |        82.83% |        82.63% |
| EXP-003 | 双智能体 | General  |  **87.16%** |   **90.32%** |       90.35% |    **83.05%** |    **83.92%** |
| EXP-004 | 双智能体 | Notebook |  **87.16%** |       89.93% |   **90.79%** |        82.62% |        82.90% |

### 作答用量

| 基准             | 实验    | 架构     | 工具集   | 整题答对 |    总 token | 输出 token | 模型调用 |
| ---------------- | ------- | -------- | -------- | -------: | ----------: | ---------: | -------: |
| DABench          | EXP-001 | 单智能体 | General  |  213/257 |   3,484,374 |    134,322 |      937 |
| DABench          | EXP-002 | 单智能体 | Notebook |  208/257 |   5,508,640 |    198,653 |    1,318 |
| DABench          | EXP-003 | 双智能体 | General  |  224/257 |   7,301,039 |    377,876 |    1,646 |
| DABench          | EXP-004 | 双智能体 | Notebook |  224/257 |   7,689,314 |    428,318 |    1,671 |
| DSBench-Analysis | EXP-001 | 单智能体 | General  |  373/466 | 622,870,940 |  4,037,113 |   10,708 |
| DSBench-Analysis | EXP-002 | 单智能体 | Notebook |  386/466 | 441,499,272 |  3,004,688 |   10,226 |
| DSBench-Analysis | EXP-003 | 双智能体 | General  |  387/466 | 857,285,971 |  5,776,247 |   13,303 |
| DSBench-Analysis | EXP-004 | 双智能体 | Notebook |  385/466 | 613,093,511 |  4,273,908 |   11,438 |

## 1. 双智能体在哪些条件下得分更高？

![图 1 · 固定工具集后双智能体相对单智能体的各项得分变化](figures/architecture-accuracy.png)

图中每根柱表示同一工具集下双智能体得分减去单智能体得分，单位为百分点。零线上方表示双智能体得分更高。

- **DABench** 的三项指标在两套工具下均提高。General 和 Notebook 分别多答对 11 题和 16 题，字段级指标也提高了 4.07 至 6.06 个百分点。
- **DSBench-Analysis** 的 General 组多答对 14 题，TLAcc 和 CLAcc 分别提高 3.00、2.54 个百分点。Notebook 组少答对 1 题，TLAcc 下降 0.21 个百分点，CLAcc 却提高了 0.27 个百分点。各场比赛的题量不同，改变权重后，微小差距的方向也会变化。

仅按整题计分，双智能体答对 1,220/1,446，单智能体答对 1,180/1,446。这里同一题会按工具集计两次，且题量更大的 DSBench-Analysis 权重更高。

## 2. 切换到 Notebook 后，分数和用量如何变化？

固定双智能体架构，以 General 为参照。分数变化用百分点（pp）表示，用量和调用次数按相对变化计算。

| 基准             | 分数变化                                  | 总 token | 输出 token | 模型调用 |
| ---------------- | ----------------------------------------- | -------: | ---------: | -------: |
| DABench          | ABQ 0.00 pp，PASQ −0.39 pp，UASQ +0.44 pp |   +5.32% |    +13.35% |   +1.52% |
| DSBench-Analysis | TLAcc −0.43 pp，CLAcc −1.02 pp            |  −28.48% |    −26.01% |  −14.02% |

DABench 上，双智能体使用两套工具都答对了 224 题。按全部 456 个字段计数，Notebook 答对 414 个，General 答对 412 个。若每道题权重相同，Notebook 的平均字段正确率略低。DSBench-Analysis 上，两种计分方式都显示 Notebook 略低，其中 CLAcc 的差距更大。

DSBench-Analysis 还可以用单智能体做交叉检查。单智能体从 General 切换到 Notebook 后，总 token 同样减少了 29.12%，TLAcc 提高了 2.79 个百分点。两种架构的用量变化方向一致，得分变化则有差异。

### 四组配置的准确率与用量

![图 2 · 各配置的准确率和平均每题 token](figures/accuracy-token-tradeoff.png)

为了让每个配置对应一个点，纵轴采用 DABench 的 ABQ 和 DSBench-Analysis 的 TLAcc。越靠左表示平均每题用量越低，越靠上表示得分越高。两幅图的坐标范围不同，适合在各自基准内比较。

在固定工具集的四项比较中，双智能体都消耗了更多 token。DSBench-Analysis 上，单智能体 Notebook 用量最低，且仅比得分最高的双智能体 General 少答对 1 题。如果首要约束是 token 预算，单智能体 Notebook 仍值得保留为对照。

## 3. 节省集中在哪些题？

### 单题用量分布

![图 3 · 不同 token 阈值下的超出比例](figures/token-distribution.png)

横轴是单题 token 阈值，纵轴是用量严格超过该阈值的题目占比，两轴均使用对数刻度。分位数采用线性插值，详情见[分位数表](tables/token-quantiles.csv)。

DSBench-Analysis 的单题中位数从 99,047 增至 100,995，上升 1.97%。第 90 百分位数从约 285 万降至 139 万，降幅达 51.35%。DABench 的中位数上升 26.53%，高于总量的 5.32% 增幅。只看总量会低估典型 DABench 题目的额外开销。

### 同题比较

![图 4 · 双智能体逐题 token 消耗及答题情况](figures/paired-token-usage.png)

对角线下方的题目用 Notebook 更省。DABench 有 87/257 题落在下方。DSBench-Analysis 有 239/466 题更省，44 题相同，183 题更费。点可能重叠，可用[逐题表](tables/paired-tasks.csv)定位每道题的用量和判分。

为比较同一批题，在每个基准内按 EXP-003 与 EXP-004 的单题 token 之和降序排列，取前 10%（题数向上取整，同值按题目 ID 排序）。正节省量表示 Notebook 用量更低。

| 基准             | 分组   | 题量 | General 答对 | Notebook 答对 |  节省 token |
| ---------------- | ------ | ---: | -----------: | ------------: | ----------: |
| DABench          | 高消耗 |   26 |           17 |            17 |     700,070 |
| DABench          | 其余   |  231 |          207 |           207 |  −1,088,345 |
| DSBench-Analysis | 高消耗 |   47 |           23 |            19 | 207,912,124 |
| DSBench-Analysis | 其余   |  419 |          364 |           366 |  36,280,336 |

DSBench-Analysis 共节省 244,192,460 token，其中 207,912,124 来自高消耗组。即使单看其余 419 题，Notebook 仍节省 31.27%。这项[分组分析](tables/token-tail.csv)依据实际运行用量事后划分，不能据此推断题目的固有难度或节省的具体机制。

### 正确性变化

![图 5 · 固定工具集或架构后，仅一方答对的题数](figures/paired-correctness.png)

左图固定工具集，右图固定架构。两组都对或都错的题目从图中省略，完整计数见[配对比较表](tables/paired-comparisons.csv)。

双智能体在 DABench 上同为 224 题全对，但两套工具各有 7 题独自答对。DSBench-Analysis 上，33 题只有 General 答对，31 题只有 Notebook 答对。若进一步分析失分原因，建议优先复核这 64 道题，结合轨迹确认是否实际调用了 Investigator。

## 统计口径与局限

- 使用归档的最终计分记录，按基准和 `taskId` 配对。按 `run.json` 的 `attempt` 选择最终尝试，保留重试后的有效作答。DSBench-Analysis 沿用已保存的裁判判分。
- [配对比较表](tables/paired-comparisons.csv)的差值按右侧配置减左侧配置计算。`delta_pp` 对应 ABQ 或 TLAcc，`delta_pasq_pp`、`delta_uasq_pp`、`delta_case_accuracy_pp` 分别对应 PASQ、UASQ、CLAcc。不适用的指标留空。
- token 包含作答模型的输入、输出和缓存用量，双智能体合计两个角色。裁判调用和未计分的失败尝试不计入。缓存读取和输出的计价可能不同，因此用量降幅不能直接换算为费用降幅。
- 各配置均使用 `deepseek/deepseek-flash`、思考等级 `off` 和 Docker。DSBench-Analysis 使用 `openai/gpt-6.2-sol` 评分。实验之间存在代码、提示词和并发差异。每个配置仅有一轮全量结果，优化过程中也参考过这些基准的轨迹。这些差值用于描述已观测结果，尚不足以证明统计非劣性或未见任务上的泛化能力。

## 复现方法

在仓库根目录执行以下命令。脚本通过内联依赖声明指定 Python 3.12 及绘图库版本。首次使用 uv 可能需要下载依赖。

```sh
uv run --script research/analysis/plot.py
```

如果已安装项目的 Python 运行环境，也可执行 `runtime/python/.venv/bin/python -B research/analysis/plot.py`。

脚本只读取 [experiments](../experiments/) 下的归档，不依赖本地运行轨迹，也不调用模型。它会先核对配置、题目集合、逐题得分汇总和用量，再重新生成 [5 份 CSV](tables/) 与 [5 张图](figures/)。默认只输出 600 dpi PNG，按 160 mm 通栏宽度排版。图号、标题和说明留给论文排版。需要同时导出矢量图时运行 `uv run --script research/analysis/plot.py --svg`，SVG 中的文字会转为路径。

中文使用 [Noto Serif CJK SC](https://github.com/notofonts/noto-cjk/tree/main/Serif/OTF/SimplifiedChinese) 常规宋体，英文与数字使用 Matplotlib 自带的 STIXGeneral。脚本优先加载 `~/.local/share/fonts/NotoSerifCJKsc-Regular.otf`，缺少该文件时使用随附的[字形子集](fonts/NotoSerifSC-Subset.otf)（[SIL OFL 1.1](fonts/OFL.txt)），无需手动安装字体。

本文的结果解读为手工撰写，重新绘图不会覆盖本文。
