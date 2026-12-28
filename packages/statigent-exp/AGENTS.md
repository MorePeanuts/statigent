# statigent-exp 协作指南

## 包的定位

`statigent-exp` 是基于 `pi-coding-agent` SDK 构建的数据分析双智能体。pi 分别驱动两个独立会话的 ReAct 循环。Analyst 决定调查方向、解释结果并交付回答，Investigator 探查数据、执行计算并核验结果。

## 工程约定

- `runAnalysis` 负责组装、运行和释放两个会话。两者共用模型、推理等级和 `TaskEnvironment`，各自维护消息历史。传入已有环境时，由调用方负责释放。
- 两个角色的默认系统提示词分别在 `src/prompts/analyst.ts` 和 `src/prompts/investigator.ts` 中维护。英文提示词按职责分段，每段前用中文注释说明对应指令。切换工具集时，只调整 Investigator 的工具及配套指引。
- `src/tools/investigation-tools.ts` 组装 Investigator 的工具。Notebook 的进展提醒按任务累计单元格新增和编辑次数，只追加到工具返回内容，不改变共享运行时的默认行为。
- `src/tools/investigate.ts` 定义 Analyst 调用的调查工具。`src/investigator.ts` 在同一会话中串行处理请求，首次调查时附上用户原题，每次只向 Analyst 返回本轮调查回复。
- `src/tools/calculate.ts` 仅供 Analyst 独立核验已有数值，使用白名单表达式且无持久状态，不连接任务环境。
- 会话创建和共享工具复用 `agent-runtime`。工具通过 `TaskEnvironment` 访问文件、执行命令或操作 Notebook。本地和 Docker 后端的执行细节由 `environment` 包封装。
- 每轮调查通过 pi 的自定义条目记录起止、序号和 Analyst 侧的工具调用 ID。标记不进入模型上下文。`src/trajectory.ts` 按调查顺序还原协作过程，评分时只保留一次调查回复。调整评分轨迹格式时同步检查 CLI 中的轨迹版本。
- 运行结束时分别报告两个角色的用量和实际发起的调查次数。合计用量包含两个会话，调查工具调用计在 Analyst 一侧。
- `src/replay.ts` 在指定决策点截断 Analyst 会话。不得把后续结果、调查侧隐藏历史或最终工作区内容补入实验输入。
