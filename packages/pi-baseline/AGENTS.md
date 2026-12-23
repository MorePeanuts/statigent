# pi-baseline 协作指南

## 包的定位

`pi-baseline` 是基于 `pi-coding-agent` SDK 构建的数据分析智能体基线。ReAct 循环由 pi 实现。本包使用 SDK 提供的循环，通过提示词、工具和技能定制智能体处理数据分析任务的行为。

## 工程约定

- `runAnalysis` 负责组装和运行 SDK 会话。模型、系统提示词和工具集可由调用方分别指定，省略时使用各自的默认值。
- 默认系统提示词在 `src/prompt.ts` 中维护，共享工具集在 `../agent-runtime/src/tools/` 下定义。扩展技能时，通过 SDK 的资源加载机制接入，使提示词、工具和技能可以分别维护和组合。
- 工具通过 `TaskEnvironment` 访问文件、执行命令或操作 notebook。本地和 Docker 后端的执行细节由 `environment` 包封装，两种后端共用工具定义。
