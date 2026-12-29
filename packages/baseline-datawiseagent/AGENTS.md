# baseline-datawiseagent 协作指南

- `python/install.py` 固定上游提交和归档的 SHA-256，升级时同步更新两者。上游通过当前目录读取配置并写日志，`src/index.ts` 为每次尝试复制独立源码。
- `python/runner.py` 通过 [python-agent-runtime](../python-agent-runtime/src/index.ts) 接入模型和 Notebook。内核重启后由官方 `Session.rerun_cells` 重放保留的单元格，避免桥接层重复执行。
- `python/workspace.py` 在任务环境中运行。回退只清空 `working/`，保留 `data/`、`artifacts/`、Notebook 和交付文件。修改时验证软链接不会导致误删。
- 调整答案提取时，核对完成标记后跟 Markdown 单元格和直接跟纯文本两种情况。
