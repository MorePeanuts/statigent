# AutoGen

本基线使用 [Microsoft AutoGen](https://github.com/microsoft/autogen) AgentChat 0.7.5。助手生成 Python 代码，执行器在同一个 Notebook 内核中运行代码并返回结果。两者轮流发言，只有助手调用模型，每题最多 10 次。数据分析提示词和终止条件由本项目定义。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令，CLI 会自动选择 Notebook 工具集。

```sh
uv sync --locked --project packages/baseline-autogen/python
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent autogen --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/conversation.json` 中查看双角色对话，在 `sessions/trajectory.jsonl` 中核对模型回复和代码执行结果。
