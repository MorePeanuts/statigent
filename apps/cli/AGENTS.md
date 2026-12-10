# CLI 协作指南

## 定位与命令规划

`apps/cli` 提供统一的 `statigent` 终端入口，评测相关命令归入 `statigent eval`。使用 Commander 定义命令，在 `src/index.ts` 组装命令树，具体命令放在 `src/commands/`。在仓库根目录运行 `pnpm build` 后，可用 `pnpm statigent eval prepare --help` 查看参数和可选数据集。

当前已实现数据准备、缓存状态查询和智能体评测。后续设想包括用裸 `statigent` 启动默认智能体的 TUI，用 `statigent run` 以无头模式执行分析任务并输出报告，以及提供 `config`、`help` 等入口。具体交互和参数待讨论。评测默认使用 Docker，可通过 `--environment local` 切换到本地后端。

## 评测数据命令

- `eval --benchmark <名称> [--task-id <任务 ID>]` 默认选择全部任务，在输出目录下按顺序为每题创建独立子目录；可重复传入 `--task-id`，也可一次提供多个 ID，按首次出现顺序选题并去重。显式选择一题时直接使用输出目录作为本题工作区。本地后端按题复制输入，结束时清理副本；Docker 后端只读挂载输入，将脚本和报告保存在本题的 `workspace/` 子目录。工作区中的 `session.jsonl` 记录会话，`result.json` 保存回答、实际模型、评分或失败原因，以及执行和评分耗时。会话用量按 SDK 记录的助手消息数统计模型调用，另计工具调用和 token 用量；未建立会话时用量为 null。输出目录中的 `summary.json` 汇总全部选中任务。运行或评分失败时继续下一题，结束后返回非零退出码。
- `eval resume <run-dir> [--task-id <ids...>]` 根据 `run.json` 中的题目顺序、数据版本、模型和工具集恢复评测。已经评分（包括零分）就跳过，有完整回答就只补评分，其他选中的题重新执行。首次工作区沿用原布局；重跑保存到 `retries/task-N/attempt-M/`，旧会话可单独查看。每个运行目录同一时间由一个 CLI 调度。
- 恢复指定题目后，`summary.json` 仍按原计划汇总。若仍有未完成且没有终态记录的题，`pending` 记录数量，`scores` 暂为 null。`usage` 只累加每道已评分题对应会话的用量，`tasksWithUsage` 统计其中有用量的题数。
- 会话内的模型请求重试由 pi SDK 依据项目 `config/settings.json` 的 `retry` 配置执行。会话重试耗尽后保留单题失败结果，可通过 resume 重新执行。
- `eval --toolset general|notebook` 选择工具集，默认 `general`。选择 `notebook` 时为任务环境启用 notebook；汇总记录 `benchmark`、`agent`、`toolset`、`environment` 和请求的模型。
- `eval prepare <benchmark>` 准备指定数据集，`eval prepare all` 准备全部已注册数据集。可选名称和帮助文本从 `benchmarks` 包的注册表生成。新增 benchmark 时在其 adapter 中显式注册。
- `eval status` 只读检查各数据集当前版本的缓存，显示有效文件数和就绪状态。它与 `prepare` 共用 `--cache-dir`，默认指向仓库根目录的 `.cache/benchmarks/`，与启动命令时的工作目录无关。
- CLI 负责选择数据集、调度任务和展示结果。文件清单、下载和完整性校验由各 benchmark adapter 负责。每次 `prepare` 创建一个下载池，所有选中的 adapter 共享 5 个文件下载名额。
- `prepare` 在交互终端为每个需要下载的数据集显示一条进度条，按本次待下载的文件数计数。进度、摘要和错误写入 stderr，成功准备的数据目录逐行写入 stdout，方便脚本读取。非交互环境使用静态摘要。有数据集失败时，等待其余数据集结束后以非零状态退出。
