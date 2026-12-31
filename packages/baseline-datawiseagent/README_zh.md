# DatawiseAgent

本基线直接调用 [DatawiseAgent 官方实现](https://github.com/zimingyou01/DatawiseAgent/tree/64f3164869fa2558e7385d0e33a241aee2baf37f)，保留规划、增量执行、自调试和回退流程。`dsbench-modeling` 使用 Notebook 和训练脚本混合模式，其他评测集使用 Notebook 模式。

## 代码执行与交付

官方流程生成并执行单元格，项目的 `Kernel` 将代码发给评测环境的 Notebook。会话初始化时先执行一次包版本检查。发生回退时，由上游会话在内核重启后重放保留的单元格。

`<end_step>` 结束当前执行步骤。接下来由规划阶段决定回退、继续或提交。规划信号无效时，上游默认回退。如果回退后只剩用户指令，适配器向上游返回“无当前步骤”，使其能在原有步数限制内继续。

收到 `<Fulfill USER INSTRUCTION>` 完成信号后，只提取该轮 Markdown 单元格的正文，或直接跟在标记后的纯文本。这样能保留单个选项字母，也能避免将代码和中间输出拼入答案。达到上限仍未收到完成信号时，文本题记录为运行失败，文件题交给原评分器检查工作区。

## 运行一题

先按 [CLI 指南](../../apps/cli/README_zh.md#首次运行) 构建项目、准备 Docker 镜像并配置默认模型。在仓库根目录执行以下命令。首次安装需要 `uv` 和 `curl`，安装脚本会下载并校验固定版本的官方源码。

```sh
pnpm --filter baseline-datawiseagent run setup
pnpm statigent eval prepare infiagent-dabench
pnpm statigent eval run --agent datawiseagent --benchmark infiagent-dabench --task-id 0
```

在本次尝试的 `sessions/session.json` 中查看官方会话历史，在 `sessions/trajectory.jsonl` 中查看实际执行和内核重启记录。
