# environment 协作指南

## 包的定位

`TaskEnvironment` 为一次数据分析任务提供工作区、文件访问和进程执行能力。同一任务中的多个智能体可以共用一个环境。工具的名称、参数和结果格式由工具适配层定义，本包保持独立于 pi SDK。

调用方负责选择后端。CLI 评测默认使用 Docker，也可以显式选择本地实现。切换后端时，智能体应能继续使用相同的工具和调用参数。

## 工作区与生命周期

- 文件操作使用相对于工作区根目录的路径。命令从工作区根目录启动，通过回调传递输出，支持取消，并在正常结束时返回退出码。
- 创建环境的一方负责在任务结束时调用 `dispose()`。借用环境的会话可与其他会话共享工作区，由创建方统一释放。
- 本地后端默认创建临时目录，释放时清理该目录。调用方指定目录时，本地环境负责创建缺失的目录，释放后默认保留输入文件和任务产物。设置 `cleanupInputsOnDispose` 时，释放持久工作区会清理本次复制到指定位置的输入文件。设置 `exclusive` 时，目标目录必须由本次创建。`dispose()` 可重复调用。

## 本地权限边界

本地后端的文件接口拒绝绝对路径、越界路径和符号链接。子进程则以当前用户的系统权限运行，工作目录仅决定其起始位置。调用方可以通过 `beforeExec` 在启动进程前检查命令并拒绝执行。

## Notebook 会话

创建 local 或 Docker 环境时，传入 `{ notebook: true }` 启用会话。默认关闭，此时 `environment.notebook` 为 `undefined`。启用后通过 `environment.notebook` 提供单元格操作。每个任务维护一份 `analysis.ipynb`，首次执行单元格时才启动 Jupyter Server 和 Python 内核。环境负责关闭两者。Docker 通过 exec 流转发到容器内的 Unix socket，保留禁网模式。

在准备好本地 Python 虚拟环境和 Docker 镜像后，运行 `pnpm build` 和 `node --test packages/environment/test/notebook.test.mjs`，可在两个后端验证同一组会话行为。

## Docker 后端

- 在仓库根目录执行 `docker build -t statigent-python:local runtime/python` 准备共享镜像；Python 依赖变动后重新构建。
- 运行时通过 `dockerode` 调用 Docker Engine API，本机 Unix socket 可由 Docker context 指定。
- 每个任务独占一个容器。宿主机任务目录保存会话和评分，其新建的 `workspace/` 子目录以可写方式挂载到容器的 `/workspace`。输入文件逐个只读挂载到题目声明的位置。
- 工具在容器中操作文件和执行命令。容器禁用外部网络，以只读根文件系统运行，并提供独立的临时目录。命令取消时终止其进程组。释放环境时删除容器和输入挂载占位文件；指定持久目录时保留任务产物。
