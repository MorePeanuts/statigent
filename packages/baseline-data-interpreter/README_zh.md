# Data Interpreter

本基线直接调用 [MetaGPT 的 Data Interpreter](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/roles/di/data_interpreter.py)。所有评测集均使用默认的 `plan_and_act` 模式，按计划逐项生成并执行代码。保留执行失败后的重试，未启用工具推荐和专门的反思提示。

## 代码执行与交付

规划器和代码生成器接收相同的题面与交付要求。MetaGPT 的执行动作通过 `TaskExecutor` 在评测环境的 Notebook 中运行单元格。适配器将文本展示结果转换为 MetaGPT 能读取的输出，保留其错误处理和重试流程。

所有子任务成功后，DABench 从后往前查找输出末尾单独成行的 `@字段[值]`，允许多个字段分行打印。DSBench-Analysis 从后往前取带 `FINAL ANSWER:` 的输出中的答案。未找到明确提交时沿用最后一步的执行结果。DAComp-DA 要求计划包含写入并检查报告和图表的步骤，由文件评分器检查实际交付。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令，CLI 会自动选择 Notebook 工具集。

```sh
uv sync --locked --project packages/baseline-data-interpreter/python
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent data-interpreter --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/plan.json` 中查看任务依赖和各步结果，在 `sessions/trajectory.jsonl` 中核对实际执行的代码和输出。
