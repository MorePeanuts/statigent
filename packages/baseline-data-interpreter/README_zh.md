# Data Interpreter

本基线直接调用 [MetaGPT 的 Data Interpreter](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/roles/di/data_interpreter.py)。所有评测集均使用默认的 `plan_and_act` 模式，按计划逐项生成并执行代码。保留执行失败后的重试，未启用工具推荐和专门的反思提示。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令，CLI 会自动选择 Notebook 工具集。

```sh
uv sync --locked --project packages/baseline-data-interpreter/python
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent data-interpreter --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/plan.json` 中查看任务依赖和各步结果。所有子任务成功完成后，取最后一个子任务的执行结果作为回答。
