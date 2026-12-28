import { defineTool } from "@earendil-works/pi-coding-agent";
import { cellTimeout } from "environment";
import type {
  KernelState,
  NotebookCell,
  NotebookCellSummary,
  NotebookOutput,
  NotebookRun,
  TaskEnvironment,
} from "environment";
import { Type } from "typebox";
import {
  formatOutputs,
  maxOutputChars,
  outputPage,
} from "./notebook-output.js";

const cellId = Type.String({
  minLength: 1,
  description:
    "Stable cell ID such as c1. Use notebook_status to list cell IDs.",
});
const source = Type.String({ description: "Full Python source for the cell" });
const run = Type.Optional(Type.Boolean({ default: true }));
const timeout = Type.Optional(
  Type.Integer({
    ...cellTimeout,
    description: `Execution limit in seconds per cell, excluding kernel startup. Defaults to ${cellTimeout.default}.`,
  }),
);

function result(text: string, outputs: NotebookOutput[] = []) {
  return {
    content: [{ type: "text" as const, text }, ...formatOutputs(outputs)],
    details: {},
  };
}

function cellLabel(cell: NotebookCellSummary) {
  const status = {
    unrun: "Not executed",
    modified: "Modified",
    ok: "OK",
    error: "Error",
    timeout: "Timed out",
  }[cell.status];
  const stale = cell.possiblyStale ? " | Possibly stale" : "";
  return `${cell.id} | In [${cell.executionCount ?? " "}] | ${status}${stale}`;
}

function notebookSummary(cells: NotebookCellSummary[], state: KernelState) {
  const kernel = {
    not_started: "Not started",
    ready: "Ready",
    state_lost: "State lost. Use restart_kernel before running more cells.",
    unavailable: "Unavailable",
  }[state];
  if (!cells.length) return result(`Notebook is empty. Kernel: ${kernel}`);
  const entries = cells.map((cell, index) => {
    const label = `${index + 1}. ${cellLabel(cell)}`;
    const line = cell.firstLine.trim();
    return line ? `${label}\n   ${line}` : label;
  });
  return result(
    `Notebook: ${cells.length} ${cells.length === 1 ? "cell" : "cells"} | Kernel: ${kernel}\n\n${entries.join("\n\n")}`,
  );
}

function executionResult(cell: NotebookCell, prefix = "") {
  let header = `${prefix}Cell ${cellLabel(cell)}`;
  if (cell.status === "error") {
    header +=
      " | Earlier statements may have changed kernel state. For reusable code, fix this cell with edit_cell before depending on it.";
  }
  if (cell.timeout) {
    header += ` after ${cell.timeout.seconds}s. `;
    header += cell.timeout.kernelRestarted
      ? "Kernel restarted without replay. Variables were lost. Code, files and previous outputs remain. Rerun required setup cells."
      : "Kernel ready. Partial changes may persist. Check state before retrying.";
  }
  return cell.outputs.length
    ? result(`${header}\n`, cell.outputs)
    : result(`${header} | No output`);
}

function sequenceResult(
  { total, executed, last }: NotebookRun,
  restarted: boolean,
) {
  const prefix = restarted ? "Kernel restarted. " : "";
  if (!last) return result(`${prefix}No cells to execute.`);
  if (last.status !== "ok") {
    return executionResult(
      last,
      `${prefix}Execution stopped at cell ${executed} of ${total}.\n` +
        `${executed - 1} completed, ${total - executed} not executed.\n\n`,
    );
  }
  const count = total === 1 ? "1 cell" : `All ${total} cells`;
  const summary = `${prefix}${count} executed successfully.`;
  return restarted ? result(summary) : executionResult(last, `${summary}\n\n`);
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
        "Inspect existing work only when needed. List cells and kernel state. Possibly stale means earlier cells changed or ran again. Pass cell_id to inspect the source and latest output. With cell_id, specify output_offset or output_limit to read a page of text only, without running the cell again.",
      parameters: Type.Object({
        cell_id: Type.Optional(cellId),
        output_offset: Type.Optional(
          Type.Integer({
            minimum: 0,
            description:
              "Zero-based character offset in the cell's text output, excluding images and terminal control codes. Defaults to 0.",
          }),
        ),
        output_limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: maxOutputChars,
            description: `Maximum characters to read in a text page. Defaults to ${maxOutputChars}.`,
          }),
        ),
      }),
      executionMode: "sequential",
      async execute(_callId, { cell_id, output_offset, output_limit }) {
        const paging =
          output_offset !== undefined || output_limit !== undefined;
        if (cell_id === undefined) {
          if (paging)
            throw new Error("Provide cell_id to read a page of output.");
          return notebookSummary(
            await notebook.listCells(),
            notebook.kernelState,
          );
        }
        const cell = await notebook.getCell(cell_id);
        if (!paging) return inspectionResult(cell);
        const page = outputPage(
          cell.outputs,
          output_offset ?? 0,
          output_limit ?? maxOutputChars,
        );
        const label =
          cell.status === "modified"
            ? "Previous output (before edit)"
            : "Output";
        return result(`Cell ${cellLabel(cell)}\n\n${label}: ${page}`);
      },
    }),
    defineTool({
      name: "insert_cell",
      label: "Insert cell",
      description:
        "Start here for a new task. Append a Python cell, or pass after_cell_id to insert it after a specific cell. The cell runs immediately by default. Set run to false to insert without executing.",
      parameters: Type.Object({
        source,
        after_cell_id: Type.Optional(cellId),
        run,
        timeout,
      }),
      executionMode: "sequential",
      async execute(
        _callId,
        { source, after_cell_id, run = true, timeout },
        signal,
      ) {
        const id = await notebook.insertCell(source, after_cell_id);
        if (run)
          return executionResult(await notebook.runCell(id, signal, timeout));
        return result(`Inserted cell ${id}.`);
      },
    }),
    defineTool({
      name: "edit_cell",
      label: "Edit cell",
      description:
        "Fix an existing cell and rerun it by default. Provide either source for a full rewrite OR old_text and new_text for a unique exact patch. Check for side effects before rerunning.",
      parameters: Type.Object({
        cell_id: cellId,
        source: Type.Optional(source),
        old_text: Type.Optional(
          Type.String({
            description: "Unique exact text including whitespace.",
          }),
        ),
        new_text: Type.Optional(
          Type.String({
            description:
              "Literal replacement. Use empty text to remove the match.",
          }),
        ),
        run,
        timeout,
      }),
      executionMode: "sequential",
      async execute(
        _callId,
        { cell_id, source, old_text, new_text, run = true, timeout },
        signal,
      ) {
        // 两种编辑模式互斥。整格替换也走环境的唯一匹配和下游过期标记。
        if (
          source !== undefined &&
          old_text === undefined &&
          new_text === undefined
        ) {
          const cell = await notebook.getCell(cell_id);
          await notebook.editCell(cell_id, cell.source, source);
        } else if (
          source === undefined &&
          old_text !== undefined &&
          new_text !== undefined
        ) {
          await notebook.editCell(cell_id, old_text, new_text);
        } else {
          throw new Error(
            "Provide either source or both old_text and new_text.",
          );
        }
        if (run)
          return executionResult(
            await notebook.runCell(cell_id, signal, timeout),
          );
        return result(
          `Updated cell ${cell_id}. Run the cell to apply changes.`,
        );
      },
    }),
    defineTool({
      name: "run_cell",
      label: "Run cell",
      description:
        "Run a cell in the current kernel. Set run_below to true to run this and subsequent cells in order, stopping on error or timeout. Return the last executed cell's output.",
      parameters: Type.Object({
        cell_id: cellId,
        run_below: Type.Optional(Type.Boolean({ default: false })),
        timeout,
      }),
      executionMode: "sequential",
      async execute(_callId, { cell_id, run_below, timeout }, signal) {
        if (run_below)
          return sequenceResult(
            await notebook.runBelow(cell_id, signal, timeout),
            false,
          );
        return executionResult(
          await notebook.runCell(cell_id, signal, timeout),
        );
      },
    }),
    defineTool({
      name: "delete_cell",
      label: "Delete cells",
      description:
        "Remove one or more cells together. Supply a nonempty array of distinct cell IDs. Kernel variables and other effects of past executions persist.",
      parameters: Type.Object({
        cell_ids: Type.Array(cellId, { minItems: 1, uniqueItems: true }),
      }),
      executionMode: "sequential",
      async execute(_callId, { cell_ids }) {
        await notebook.deleteCells(cell_ids);
        const deleted =
          cell_ids.length === 1
            ? `cell ${cell_ids[0]}`
            : `${cell_ids.length} cells (${cell_ids.join(", ")})`;
        return result(`Deleted ${deleted}. Kernel state is unchanged.`);
      },
    }),
    defineTool({
      name: "restart_kernel",
      label: "Restart kernel",
      description:
        "Restart the kernel and clear all outputs and execution counts. By default, rerun all cells in order, stopping on error or timeout. Set run_all to false to leave all cells unexecuted.",
      parameters: Type.Object({
        run_all: Type.Optional(Type.Boolean({ default: true })),
        timeout,
      }),
      executionMode: "sequential",
      async execute(_callId, { run_all = true, timeout }, signal) {
        const run = await notebook.restartKernel(run_all, signal, timeout);
        if (!run_all)
          return result(
            "Kernel restarted. Outputs cleared. No cells executed.",
          );
        return sequenceResult(run, true);
      },
    }),
  ];
}
