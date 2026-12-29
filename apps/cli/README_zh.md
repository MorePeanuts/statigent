# Statigent CLI

`pnpm statigent eval` 用于准备评测数据、在指定题目上运行数据分析智能体，并保存会话、回答和评分。以下命令均在仓库根目录执行。

## 首次运行

先安装依赖并构建 CLI 及其依赖的工作区包：

```sh
pnpm install
pnpm build
```

评测默认使用 Docker。启动 Docker 后，构建任务使用的 Python 镜像：

```sh
docker build -t statigent-python:local runtime/python
```

如果选择本地执行，使用 `uv sync --locked --project runtime/python` 准备 Python 环境，并在启动评测时传入 `--environment local`。

运行智能体前，为所选模型配置凭据。项目从 `config/settings.json` 读取默认提供商和模型，可以在本机的 `config/auth.json` 中填写对应提供商的 API key。使用默认配置跑 DABench 第 0 题：

```sh
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval --benchmark infiagent-dabench --task-id 0
```

CLI 启动评测时会打印本次运行的目录，结束时输出 JSON 汇总。各子命令均可追加 `--help` 查看参数，例如 `pnpm statigent eval resume --help`。

### 使用自定义裁判模型

要通过兼容 OpenAI Responses API 的中转服务评分，可将 [模型配置示例](../../config/models.example.json) 复制为 `config/models.json`。如果已有该文件，合并 `providers` 中的条目即可。Git 会忽略本地的 `config/models.json`。

将 `baseUrl` 改为服务的 API 基础地址（不含末尾的 `/responses`），将 `your-model-id` 换成实际模型 ID，并按模型能力调整 `reasoning` 和 `input`。示例从环境变量 `RELAY_API_KEY` 读取密钥。评测时用 `--judge-model custom/your-model-id` 指定裁判，作答模型保持不变。

## 准备与检查数据

| 命令                                            | 用途                                                                   |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm statigent eval status`                    | 检查所有已注册数据集，显示有效文件数和状态（已就绪、未准备或需修复）。 |
| `pnpm statigent eval prepare infiagent-dabench` | 校验指定数据集，只下载缺失或校验失败的文件，可重复执行。               |
| `pnpm statigent eval prepare dacomp-da`         | 准备英文题目、数据库及裁判使用的评分细则、参考报告和图表。             |
| `pnpm statigent eval prepare all`               | 准备所有已注册的数据集，复用已有缓存。                                 |

默认缓存位置是仓库根目录下的 `.cache/benchmarks/`。如需更换，在 `prepare`、`status` 和启动评测的命令中传入相同的 `--cache-dir <目录>`。[已收录的评测集及评分方式](../../packages/benchmarks/README_zh.md)

## 选择题目和运行配置

`eval` 默认执行 `run`，也可以显式写成 `eval run`。例如，使用 Notebook 工具集并行运行第 0 和第 5 题，并指定一个新目录保存结果：

```sh
pnpm statigent eval run --benchmark infiagent-dabench --task-id 0 5 \
  --toolset notebook -j 2 --output-dir .cache/runs/dabench-notebook
```

| 参数                          | 用法与默认值                                                                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--benchmark <名称>`          | 必填，目前支持 `infiagent-dabench`、`dsbench-analysis`、`dsbench-modeling` 和 `dacomp-da`。                                                                                            |
| `--task-id <ID...>`           | **省略时运行整个评测集**。支持 `--task-id 0 5` 或 `--task-id 0 --task-id 5`，按首次出现的顺序去重。                                                                                    |
| `-j, --concurrency <n>`       | 同时执行的最大题数，默认为 1。每道运行中的题目独占一个执行环境。                                                                                                                       |
| `--agent <名称>`              | `pi-baseline`（默认）运行单智能体，`statigent-exp` 运行 Analyst 和 Investigator 两个会话。                                                                                             |
| `--model <提供商/模型>`       | 例如 `deepseek/deepseek-flash`。省略时使用项目默认模型。                                                                                                                               |
| `--judge-model <提供商/模型>` | 需要模型裁判时使用。省略时取 pi 的默认模型，单独指定 `--model` 只改变作答模型。补评沿用运行计划里的裁判。                                                                              |
| `--thinking-level <等级>`     | 使用 pi 的统一推理等级。当前 `deepseek/deepseek-flash` 支持 `off`、`low`、`high`、`max`。省略时按模型配置和 pi 默认值解析。CLI 将等级保存到 `run.json` 和 `summary.json`，恢复时沿用。 |
| `--toolset <工具集>`          | `general`（默认）使用文件与 Bash 工具；`notebook` 使用 Jupyter 单元格。                                                                                                                |
| `--environment <后端>`        | `docker`（默认）或 `local`。两种后端均支持上述工具集。                                                                                                                                 |
| `--output-dir <目录>`         | 默认在 `.cache/runs/eval-<UUID>/` 新建运行目录。已有评测使用 `resume` 继续。                                                                                                           |
| `--cache-dir <目录>`          | 指向准备数据时使用的缓存根目录。                                                                                                                                                       |

在相同题目和环境上切换到双智能体时，选择另一个输出目录。双智能体的 `--toolset` 只切换 Investigator 的工具，Analyst 始终可使用文件工具和 `investigate`。

```sh
pnpm statigent eval run --benchmark infiagent-dabench --task-id 0 5 \
  --agent statigent-exp --toolset notebook -j 2 --output-dir .cache/runs/dabench-dual
```

DAComp-DA 的细则、文本和图表判定共用一个支持图片的裁判模型。可以先选一道题运行。

```sh
pnpm statigent eval run --benchmark dacomp-da --task-id dacomp-006 \
  --toolset notebook --judge-model deepseek/deepseek-flash
```

## 查看结果

先看运行目录下的 `summary.json`，了解整场评测的得分、待完成题数和用量。查看单道题时，打开 `result.json` 获取最终回答、评分或失败原因。基线将会话保存在 `session.jsonl` 中。双智能体分别保存 `sessions/analyst.jsonl` 和 `sessions/investigator.jsonl`，可按 [双智能体回放说明](../../packages/statigent-exp/README_zh.md#查看协作过程) 查看每次请求及其对应的计算过程。

本地和 Docker 环境都将任务产物保存在尝试目录的 `workspace/` 下，会话记录和评分结果位于工作区外。本地 Bash 和 Python 仍能访问宿主机路径，需要隔离时使用 Docker。

`run.json` 和 `summary.json` 保存启动时的 Git 提交 `gitCommit`、是否存在未提交改动 `gitDirty` 和评分轨迹版本 `trajectoryVersion`。无法读取 Git 信息时前两项为 `null`。版本记录供核对，恢复命令不会切换代码版本。

`result.json` 中的 `runDurationMs` 从开始创建环境计至作答结束，不含评分。`durationMs` 还计入评分耗时。双智能体增加按角色拆分的 `roleUsage` 和实际发起的调查次数 `investigations`，总用量 `usage` 已包含两个角色。汇总沿用已评分题最终采用的尝试，`runDurationMs` 是各题累计值，并发时可能超过整场实际耗时。

使用模型裁判的评测在 `result.json` 和 `summary.json` 中单独记录 `judgeUsage`。其中 `modelCalls`、`tokens` 和 `durationMs` 只累计返回有效判定的调用，判定答案错误也算成功。汇总中的 `tasksWithUsage` 表示有裁判用量记录的已评分题数，包括无需调用裁判就能评分的题目。旧结果缺失的用量不会补算。估算费用时，分别按智能体和裁判模型的单价计算。

每次请求在对应尝试目录的 `judge.jsonl` 中追加一行，记录开始时间、模型、耗时和状态。仅成功调用（`success`）记录 Token 数。报错（`error`）、中止（`aborted`）和判定格式无效（`invalid`）的调用只留日志。补评时从该日志恢复用量，复用评分断点不会重复计数。评分失败时，已成功的调用保留在单题记录中，待评分完成后才计入汇总。

DSBench Modeling 以竞赛名称作为任务 ID，例如 `--benchmark dsbench-modeling --task-id titanic`。评分和补评都读取该次作答生成的 `workspace/submission.csv`。

DAComp-DA 从对应工作区读取 `final_result.md` 和图表，按需调用原智能体的轨迹读取器提取可见分析过程。双智能体逐轮展开调查计算，调查回复只计一次。每次判定成功后，运行器将中间结果写入 `result.json` 的 `checkpoints`。评分中断时，`resume` 沿用原裁判和作答，复用输入及评分要求相同的有效判定。评分完成后，`grade.items` 和 `grade.comparisons` 分别保留逐项给分和五组对比的理由。

显式指定一题时，单题文件直接保存在运行目录。批量运行时，它们分别位于 `task-1/`、`task-2/` 等子目录。目录编号从 1 开始，按选题顺序排列。上例中的 `task-2/result.json` 对应第 5 题；完整映射和运行配置保存在根目录的 `run.json` 中。

## 恢复中断或失败的评测

将包含 `run.json` 的原运行目录传给 `resume`。CLI 沿用原智能体、运行配置和题目顺序，并检查数据集和评分轨迹的版本是否与运行计划一致。以下两种调用分别恢复整场评测和只处理原计划中的第 5 题：

```sh
pnpm statigent eval resume .cache/runs/dabench-notebook
pnpm statigent eval resume .cache/runs/dabench-notebook --task-id 5
```

恢复时可以重新指定并发数，例如追加 `-j 2`。省略时默认串行。

已评分的题目（包括零分）会跳过。已有完整回答的题目只补评分；缺少回答的题目重新启动会话，重跑记录保存在 `retries/task-N/attempt-M/` 下。单次会话内的模型请求重试由 `config/settings.json` 的 `retry` 控制。

即使只恢复部分题目，`summary.json` 也按整场原计划重新汇总。仍有题目没有最终状态时，`pending` 给出数量，`scores` 暂为 `null`。用量只累计每道已评分题最终采用的会话。存在失败或待完成题目时，命令以非零状态退出。
