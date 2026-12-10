import { defineTool } from "@earendil-works/pi-coding-agent";
import type { NotebookCell, TaskEnvironment } from "environment";
import { Type } from "typebox";

const cellId = Type.String({
  minLength: 1,
  description: "Stable ID of a notebook cell",
});
const source = Type.String({ description: "Full Python source for the cell" });

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }], details: {} };
}

function cellResult({ outputs, ...cell }: NotebookCell) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(cell) },
      ...outputs,
    ],
    details: {},
  };
}

export function createNotebookTools(environment: TaskEnvironment) {
  const notebook = environment.notebook;
  if (!notebook) throw new Error("当前任务环境尚未提供 notebook 支持");
  return [
    defineTool({
      name: "notebook_status",
      label: "Inspect notebook",
      description:
        "List cell summaries in notebook order. Pass cell_id to inspect the full source and output from the most recent execution.",
      parameters: Type.Object({ cell_id: Type.Optional(cellId) }),
      executionMode: "sequential",
      async execute(_callId, { cell_id }) {
        if (cell_id !== undefined)
          return cellResult(await notebook.getCell(cell_id));
        return textResult(JSON.stringify(await notebook.listCells()));
      },
    }),
    defineTool({
      name: "insert_cell",
      label: "Insert cell",
      description:
        "Append a Python cell, or pass after_cell_id to insert it after a specific cell. By default, return the new cell ID. Set run to true to execute the cell immediately and return its ID and output.",
      parameters: Type.Object({
        source,
        after_cell_id: Type.Optional(cellId),
        run: Type.Optional(Type.Boolean({ default: false })),
      }),
      executionMode: "sequential",
      async execute(_callId, { source, after_cell_id, run }, signal) {
        const id = await notebook.insertCell(source, after_cell_id);
        if (run) return cellResult(await notebook.runCell(id, signal));
        return textResult(id);
      },
    }),
    defineTool({
      name: "edit_cell",
      label: "Edit cell",
      description:
        "Replace the entire source of a cell. Existing output is from the previous execution. Use run_cell to refresh it.",
      parameters: Type.Object({ cell_id: cellId, source }),
      executionMode: "sequential",
      async execute(_callId, { cell_id, source }) {
        await notebook.editCell(cell_id, source);
        return textResult(`Updated cell ${cell_id}`);
      },
    }),
    defineTool({
      name: "run_cell",
      label: "Run cell",
      description:
        "Execute a cell in the current Python kernel and return its output, including images or a traceback. Variables persist across executions.",
      parameters: Type.Object({ cell_id: cellId }),
      executionMode: "sequential",
      async execute(_callId, { cell_id }, signal) {
        return cellResult(await notebook.runCell(cell_id, signal));
      },
    }),
    defineTool({
      name: "delete_cell",
      label: "Delete cell",
      description:
        "Remove a cell from the notebook. Variables and other effects of its execution persist.",
      parameters: Type.Object({ cell_id: cellId }),
      executionMode: "sequential",
      async execute(_callId, { cell_id }) {
        await notebook.deleteCell(cell_id);
        return textResult(`Deleted cell ${cell_id}`);
      },
    }),
    defineTool({
      name: "restart_and_run_all",
      label: "Restart kernel and run all cells",
      description:
        "Restart the kernel, clear previous outputs, and run cells in notebook order until the first error or the end. Return cell summaries. Use notebook_status to inspect individual outputs.",
      parameters: Type.Object({}),
      executionMode: "sequential",
      async execute(_callId, _params, signal) {
        return textResult(
          JSON.stringify(await notebook.restartAndRunAll(signal)),
        );
      },
    }),
  ];
}
