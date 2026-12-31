# AutoGen

本基线使用 [Microsoft AutoGen](https://github.com/microsoft/autogen) AgentChat 0.7.5。助手生成 Python 代码，执行器在同一个 Notebook 内核中运行代码并返回结果。两者轮流发言，只有助手调用模型，每题最多 10 次。数据分析提示词和终止条件由本项目定义。

## 代码执行与交付

助手通过消息中的 Python 代码块请求执行。项目的 `NotebookExecutor` 把代码交给评测环境的 Notebook，执行器将结果作为下一条消息返回。即使代码块后写了 `TERMINATE`，也会先执行代码。带数据文件的题目会提示助手首轮先写代码。

助手提交答案时可在答案末尾附上 `TERMINATE`，也可用 `FINAL ANSWER:` 明确标出答案。DABench 还接受只包含 `@字段[值]` 的回复。单独的 `TERMINATE` 会触发纠正提示。轮次耗尽仍未提交时，文本题记录为运行失败，DAComp-DA 仍将工作区交给原评分器检查报告和图表。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令，CLI 会自动选择 Notebook 工具集。

```sh
uv sync --locked --project packages/baseline-autogen/python
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent autogen --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/conversation.json` 中查看双角色对话，在 `sessions/trajectory.jsonl` 中核对模型回复和代码执行结果。
