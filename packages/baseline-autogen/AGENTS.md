# baseline-autogen 协作指南

- `src/index.ts` 通过 [python-agent-runtime](../python-agent-runtime/src/index.ts) 接入项目模型、Notebook 和轨迹记录。角色、提示词和轮询逻辑在 `python/runner.py` 中维护。
- 执行器只运行助手消息中的 Python 代码块。助手末行单独写出 `TERMINATE` 且消息中没有可执行代码时才结束，避免跳过同一条消息里的计算。
- 调整轮次或终止条件时，检查代码报错后能否继续、代码与终止标记同现时是否先执行，以及达到上限仍未完成时是否报告失败。
