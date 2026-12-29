# baseline-data-interpreter 协作指南

- `src/index.ts` 为每次尝试准备独立的 MetaGPT 配置。`python/runner.py` 在构造角色前注册 `PiLLM`，让规划器、数据检查和代码生成都通过 [python-agent-runtime](../python-agent-runtime/src/index.ts) 调用模型。
- 保留上游的规划、输出解析和重试逻辑。Notebook 内核由项目的 `TaskEnvironment` 管理，`TaskExecutor` 负责转发单元格并转换输出。
- 评测镜像没有安装 MetaGPT。`CheckData` 所需的 `get_column_info` 随单元格发送。更新上游版本时，核对该导入方式、工具推荐和反思的默认值，并验证失败重试及最终答案提取。
