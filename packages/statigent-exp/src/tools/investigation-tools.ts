import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createAnalysisTools, type Toolset } from "agent-runtime";
import type { TaskEnvironment } from "environment";
import { notebookProgress } from "../prompts/investigator.js";

const progressInterval = 20;

export function createInvestigationTools(
  environment: TaskEnvironment,
  toolset: Toolset,
) {
  const tools: ToolDefinition[] = createAnalysisTools(environment, toolset);
  if (toolset !== "notebook") return tools;

  // 按任务累计新增和修改的单元格。只在工具结果末尾提醒，不打断调查或额外请求模型。
  let changes = 0;
  for (const tool of tools) {
    if (tool.name !== "insert_cell" && tool.name !== "edit_cell") continue;
    const execute = tool.execute;
    tool.execute = async (...args) => {
      const result = await execute(...args);
      if (++changes % progressInterval === 0) {
        result.content.push({ type: "text", text: "\n" + notebookProgress });
      }
      return result;
    };
  }
  return tools;
}
