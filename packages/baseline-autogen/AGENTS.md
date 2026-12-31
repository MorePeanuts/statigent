# baseline-autogen 协作指南

- `src/index.ts` 通过 [python-agent-runtime](../python-agent-runtime/src/index.ts) 接入项目模型、Notebook 和轨迹记录。角色、提示词和轮询逻辑在 `python/runner.py` 中维护。
- 执行器只运行助手消息中的 Python 代码块。含代码时先执行，终止判定与答案提取共用 `final_answer`，只读助手明确提交的内容。
- 调整轮次或终止条件时，检查代码报错后能否继续、代码与终止标记同现时是否先执行、单独的终止标记能否触发纠正。达到上限时，文本题要报告未完成，DAComp-DA 要保留文件评分机会。
