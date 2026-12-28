# agent-runtime 协作指南

`agent-runtime` 封装多个智能体共用的 pi SDK 能力。公共接口从 `src/index.ts` 导出。各智能体自行定义提示词、会话生命周期、任务交付和轨迹文件布局。

- `createAnalysisSession` 借用调用方提供的 `TaskEnvironment`，返回独立的 pi 会话。省略 `sessionFile` 时仅保留内存会话。需要持久化时，为各会话指定独立的宿主机文件。调用方在释放会话前读取用量。环境由创建方统一释放。
- `src/tools/` 中的工具通过 `TaskEnvironment` 访问文件、执行命令或操作 Notebook。工具使用执行环境的 `cwd`，宿主机上的会话和配置读取使用宿主机路径。
- `getSessionUsage` 返回会话的累计用量。`readSessionTrajectory` 从指定会话文件提取可见的助手文本、工具调用和文本结果。
- Notebook 的 `edit_cell` 支持传 `source` 整格替换，或同时传 `old_text`、`new_text` 精确替换唯一片段。两种方式互斥，默认整格执行。Python 异常保留为单元格输出，内核中可能有部分已生效的修改。
- 需要关联多个会话时，使用 `readSessionEntries` 读取原始条目，再用 `publicTrajectory` 提取公开内容。跨会话的关联规则留在各智能体包内。`sumUsage` 将多份用量合并到新对象，保留原始统计。
