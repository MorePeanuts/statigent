import type { TaskEnvironment } from "environment";
import { createGeneralTools } from "./general.js";
import { createNotebookTools } from "./notebook.js";

export { createFileTools } from "./files.js";
export { createGeneralTools, createNotebookTools };

export const toolsets = ["general", "notebook"] as const;
export type Toolset = (typeof toolsets)[number];

export function createAnalysisTools(
  environment: TaskEnvironment,
  toolset: Toolset,
) {
  return toolset === "notebook"
    ? createNotebookTools(environment)
    : createGeneralTools(environment);
}
