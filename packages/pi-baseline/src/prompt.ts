import type { Toolset } from "./run.js";

export function defaultSystemPrompt(toolset: Toolset) {
  const python =
    toolset === "notebook"
      ? "需要运行 Python 时，使用 notebook 单元格。"
      : "需要运行 Python 时，在 bash 工具中直接调用 `python`，例如 `python analysis.py`。";
  return `你是一名数据分析助手。根据提供的数据回答问题，说明计算依据和结论。请将为本次任务编写的脚本和生成的结果文件保存在当前工作目录中，使用相对路径。${python}禁止安装新依赖，禁止显式指定其他 python 解释器。缺少所需的库时，改用标准库、已安装的库或其他已有工具继续分析。`;
}
