import { defineTool } from "@earendil-works/pi-coding-agent";
import type {
  NotebookCell,
  NotebookCellSummary,
  NotebookOutput,
  TaskEnvironment,
} from "environment";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";

const cellId = Type.String({
  minLength: 1,
  description: "Stable cell ID. Use notebook_status to list cell IDs.",
});
const source = Type.String({ description: "Full Python source for the cell" });
const run = Type.Optional(Type.Boolean({ default: false }));

function result(text: string, outputs: NotebookOutput[] = []) {
  return {
    content: [
      { type: "text" as const, text },
      ...outputs.map((output) =>
        output.type === "text"
          ? { ...output, text: stripVTControlCharacters(output.text) }
          : output,
      ),
    ],
    details: {},
  };
}

function cellLabel(cell: NotebookCellSummary) {
  const status = {
    unrun: "Not executed",
    modified: "Modified",
    ok: "OK",
    error: "Error",
  }[cell.status];
  return `${cell.id} | In [${cell.executionCount ?? " "}] | ${status}`;
}

function notebookSummary(cells: NotebookCellSummary[]) {
  if (!cells.length) return result("Notebook is empty.");
  const entries = cells.map((cell, index) => {
    const label = `${index + 1}. ${cellLabel(cell)}`;
    const line = cell.firstLine.trim();
    return line ? `${label}\n   ${line}` : label;
  });
  return result(
    `Notebook: ${cells.length} ${cells.length === 1 ? "cell" : "cells"}\n\n${entries.join("\n\n")}`,
  );
}

function executionResult(cell: NotebookCell) {
  const header = `Cell ${cellLabel(cell)}`;
  return cell.outputs.length
    ? result(`${header}\n`, cell.outputs)
    : result(`${header} | No output`);
}

function inspectionResult(cell: NotebookCell) {
  const fence = cell.source.includes("```") ? "~~~" : "```";
  const text = `Cell ${cellLabel(cell)}\n\nSource:\n${fence}python\n${cell.source}\n${fence}`;
  if (cell.status === "unrun") return result(text);
  const label =
    cell.status === "modified" ? "Previous output (before edit)" : "Output";
  return cell.outputs.length
    ? result(`${text}\n\n${label}:`, cell.outputs)
    : result(`${text}\n\n${label}: No output`);
}

export function createNotebookTools(environment: TaskEnvironment) {
  const notebook = environment.notebook;
  if (!notebook) throw new Error("当前任务环境尚未提供 notebook 支持");
  return [
    defineTool({
      name: "notebook_status",
      label: "Inspect notebook",
      description:
        "List cell IDs, execution states, and first lines in notebook order. Pass cell_id to inspect the full source and the most recent output.",
      parameters: Type.Object({ cell_id: Type.Optional(cellId) }),
      executionMode: "sequential",
      async execute(_callId, { cell_id }) {
        if (cell_id !== undefined)
          return inspectionResult(await notebook.getCell(cell_id));
        return notebookSummary(await notebook.listCells());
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
        run,
      }),
      executionMode: "sequential",
      async execute(_callId, { source, after_cell_id, run }, signal) {
        const id = await notebook.insertCell(source, after_cell_id);
        if (run) return executionResult(await notebook.runCell(id, signal));
        return result(`Inserted cell ${id}.`);
      },
    }),
    defineTool({
      name: "edit_cell",
      label: "Edit cell",
      description:
        "Replace the entire source of a cell. Set run to true to execute it immediately and return the new output. Otherwise the previous output and kernel state are unchanged.",
      parameters: Type.Object({ cell_id: cellId, source, run }),
      executionMode: "sequential",
      async execute(_callId, { cell_id, source, run }, signal) {
        await notebook.editCell(cell_id, source);
        if (run)
          return executionResult(await notebook.runCell(cell_id, signal));
        return result(
          `Updated cell ${cell_id}. Run the cell to apply changes.`,
        );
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
        return executionResult(await notebook.runCell(cell_id, signal));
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
        return result(`Deleted cell ${cell_id}. Kernel state is unchanged.`);
      },
    }),
    defineTool({
      name: "restart_and_run_all",
      label: "Restart kernel and run all cells",
      description:
        "Restart the kernel, clear previous outputs, and run cells in notebook order. Return a completion summary or stop at the first error and show the failed cell's output.",
      parameters: Type.Object({}),
      executionMode: "sequential",
      async execute(_callId, _params, signal) {
        const cells = await notebook.restartAndRunAll(signal);
        if (!cells.length) return result("No cells to execute.");
        const index = cells.findIndex((cell) => cell.status === "error");
        if (index === -1) {
          const count =
            cells.length === 1 ? "1 cell" : `All ${cells.length} cells`;
          return result(`Kernel restarted. ${count} executed successfully.`);
        }
        const failed = await notebook.getCell(cells[index].id);
        const remaining = cells.length - index - 1;
        return result(
          `Kernel restarted. Execution stopped at cell ${index + 1} of ${cells.length}.\n` +
            `${index} completed, ${remaining} not executed.\n\nCell ${cellLabel(failed)}\n`,
          failed.outputs,
        );
      },
    }),
  ];
}
