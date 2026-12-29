# DatawiseAgent

本基线直接调用 [DatawiseAgent 官方实现](https://github.com/zimingyou01/DatawiseAgent/tree/64f3164869fa2558e7385d0e33a241aee2baf37f)，保留规划、增量执行、自调试和回退流程。`dsbench-modeling` 使用 Notebook 和训练脚本混合模式，其他评测集使用 Notebook 模式。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令。首次安装需要 `uv` 和 `curl`，安装脚本会下载并校验固定版本的官方源码。

```sh
pnpm --filter baseline-datawiseagent run setup
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent datawiseagent --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/session.json` 中查看官方会话历史，在 `sessions/trajectory.jsonl` 中查看实际执行和内核重启记录。
