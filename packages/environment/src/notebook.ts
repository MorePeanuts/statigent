import { KernelMessage } from "@jupyterlab/services";
import { randomUUID } from "node:crypto";
import { link, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { startJupyter } from "./jupyter.js";

/** 单元格 ID 在编辑或插入其他单元格后保持稳定。 */
export interface NotebookCellSummary {
  id: string;
  firstLine: string;
  status: "unrun" | "modified" | "ok" | "error";
  executionCount: number | null;
  outputPreview: string;
}

/** 面向调用方的输出视图。文本可包含标准流、表格的文本表示或异常回溯。 */
export type NotebookOutput =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: "image/png" | "image/jpeg"; data: string }; // base64

export interface NotebookCell extends NotebookCellSummary {
  source: string;
  /** 按产生顺序返回上次执行的输出；过长的文本应截断并注明。 */
  outputs: NotebookOutput[];
}

/** 对任务工作区中同一份 notebook 的操作。文档和内核的生命周期由环境管理。 */
export interface NotebookOperations {
  listCells(): Promise<NotebookCellSummary[]>;
  getCell(id: string): Promise<NotebookCell>;
  /** 默认在末尾添加，返回新 ID。 */
  insertCell(source: string, afterId?: string): Promise<string>;
  /** 替换源码并保留上次执行结果，执行过的单元格标记为 modified。 */
  editCell(id: string, source: string): Promise<void>;
  /** 删除文档中的单元格，保留内核中已有的变量。 */
  deleteCell(id: string): Promise<void>;
  /** Python 异常作为单元格输出返回，调用失败或取消则拒绝 Promise。 */
  runCell(id: string, signal?: AbortSignal): Promise<NotebookCell>;
  /** 清空内核和旧输出，按文档顺序执行，首个单元格报错时停止并返回全本摘要。 */
  restartAndRunAll(signal?: AbortSignal): Promise<NotebookCellSummary[]>;
}

type Runtime = Awaited<ReturnType<typeof startJupyter>>;
type Output =
  | ({ output_type: "stream" } & KernelMessage.IStreamMsg["content"])
  | ({ output_type: "error" } & KernelMessage.IErrorMsg["content"])
  | ({ output_type: "display_data" } & KernelMessage.IDisplayDataMsg["content"])
  | ({
      output_type: "execute_result";
    } & KernelMessage.IExecuteResultMsg["content"]);

interface CodeCell {
  id: string;
  cell_type: "code";
  metadata: { statigent: { status: NotebookCellSummary["status"] } };
  source: string;
  execution_count: number | null;
  outputs: Output[];
}

function outputView(output: Output): NotebookOutput {
  if (output.output_type === "stream")
    return { type: "text", text: output.text };
  if (output.output_type === "error")
    return { type: "text", text: output.traceback.join("\n") || output.evalue };
  for (const mimeType of ["image/png", "image/jpeg"] as const) {
    const data = output.data[mimeType];
    if (typeof data === "string") return { type: "image", mimeType, data };
  }
  const plain = output.data["text/plain"];
  return {
    type: "text",
    text:
      typeof plain === "string"
        ? plain
        : `[Display: ${Object.keys(output.data).join(", ")}]`,
  };
}

function summary(cell: CodeCell): NotebookCellSummary {
  const last = cell.outputs.at(-1);
  const preview = last && outputView(last);
  return {
    id: cell.id,
    firstLine: cell.source.split("\n", 1)[0],
    status: cell.metadata.statigent.status,
    executionCount: cell.execution_count,
    outputPreview:
      preview?.type === "image"
        ? "[image]"
        : (preview?.text.slice(0, 240) ?? ""),
  };
}

function detail(cell: CodeCell): NotebookCell {
  let remaining = 16_000;
  const outputs: NotebookOutput[] = [];
  for (const output of cell.outputs) {
    const view = outputView(output);
    if (view.type === "text") {
      if (view.text.length > remaining) {
        outputs.push({
          type: "text",
          text: view.text.slice(0, remaining) + "\n[Output truncated]",
        });
        break;
      }
      remaining -= view.text.length;
    }
    outputs.push(view);
  }
  return { ...summary(cell), source: cell.source, outputs };
}

/** One task owns this document. Serialize operations across all agents sharing the environment. */
export class NotebookSession implements NotebookOperations {
  private cells: CodeCell[] = [];
  private saved = false;
  private queue: Promise<void> = Promise.resolve();
  private lifetime = new AbortController();
  private runtime?: Runtime;
  private displayIds = new WeakMap<Output, string>();
  constructor(
    private workspace: string,
    private start: (signal: AbortSignal) => Promise<Runtime>,
  ) {}

  private schedule<T>(operation: () => T | Promise<T>): Promise<T> {
    const next = this.queue.then(() => {
      this.lifetime.signal.throwIfAborted();
      return operation();
    });
    this.queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  private find(id: string) {
    const cell = this.cells.find((cell) => cell.id === id);
    if (!cell) throw new Error(`Unknown notebook cell: ${id}`);
    return cell;
  }
  private async save(cells: CodeCell[]) {
    const file = join(this.workspace, "analysis.ipynb");
    const tmp = join(this.workspace, `.notebook-${randomUUID()}.tmp`);
    const document = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: {
          name: "python3",
          display_name: "Python 3",
          language: "python",
        },
      },
      cells,
    };
    await writeFile(tmp, JSON.stringify(document, null, 1) + "\n", {
      flag: "wx",
    });
    try {
      // First save must not replace a task input or a previous run's artifact.
      if (this.saved) await rename(tmp, file);
      else await link(tmp, file);
      this.cells = cells;
      this.saved = true;
    } finally {
      await rm(tmp, { force: true });
    }
  }
  listCells() {
    return this.schedule(() => this.cells.map(summary));
  }
  getCell(id: string) {
    return this.schedule(() => detail(this.find(id)));
  }
  insertCell(source: string, afterId?: string) {
    return this.schedule(async () => {
      const at =
        afterId === undefined
          ? this.cells.length
          : this.cells.indexOf(this.find(afterId)) + 1;
      const id = randomUUID();
      const cells = this.cells.slice();
      cells.splice(at, 0, {
        id,
        source,
        cell_type: "code",
        execution_count: null,
        outputs: [],
        metadata: { statigent: { status: "unrun" } },
      });
      await this.save(cells);
      return id;
    });
  }
  editCell(id: string, source: string) {
    return this.schedule(async () => {
      const cell = this.find(id);
      const status =
        cell.metadata.statigent.status === "unrun" ? "unrun" : "modified";
      await this.save(
        this.cells.map((c) =>
          c === cell
            ? { ...cell, source, metadata: { statigent: { status } } }
            : c,
        ),
      );
    });
  }
  deleteCell(id: string) {
    return this.schedule(async () => {
      const target = this.find(id);
      await this.save(this.cells.filter((c) => c !== target));
    });
  }
  private async execute(cell: CodeCell, signal: AbortSignal) {
    signal.throwIfAborted();
    this.runtime ??= await this.start(signal);
    signal.throwIfAborted();
    if (this.runtime.stateLost)
      throw new Error(
        "The kernel lost its state. Use restart_and_run_all to rebuild it.",
      );
    const kernel = this.runtime.kernel;
    const future = kernel.requestExecute({
      code: cell.source,
      allow_stdin: false,
    });
    let outputs: Output[] = [];
    const updates = new Map<string, KernelMessage.IDisplayDataMsg["content"]>();
    const onDisplayUpdate = (
      _sender: unknown,
      msg: KernelMessage.IIOPubMessage,
    ) => {
      if (
        msg.parent_header.msg_id === future.msg.header.msg_id &&
        KernelMessage.isUpdateDisplayDataMsg(msg)
      )
        updates.set(msg.content.transient.display_id, msg.content);
    };
    kernel.iopubMessage.connect(onDisplayUpdate);
    let clearNext = false;
    future.onIOPub = (msg) => {
      if (KernelMessage.isClearOutputMsg(msg)) {
        clearNext = msg.content.wait;
        if (!clearNext) outputs = [];
        return;
      }
      let output: Output;
      if (KernelMessage.isStreamMsg(msg))
        output = { output_type: "stream", ...msg.content };
      else if (KernelMessage.isErrorMsg(msg))
        output = { output_type: "error", ...msg.content };
      else if (KernelMessage.isDisplayDataMsg(msg))
        output = {
          output_type: "display_data",
          data: msg.content.data,
          metadata: msg.content.metadata,
        };
      else if (KernelMessage.isExecuteResultMsg(msg))
        output = {
          output_type: "execute_result",
          data: msg.content.data,
          metadata: msg.content.metadata,
          execution_count: msg.content.execution_count,
        };
      else return;
      if (clearNext) {
        outputs = [];
        clearNext = false;
      }
      outputs.push(output);
      if (
        (KernelMessage.isDisplayDataMsg(msg) ||
          KernelMessage.isExecuteResultMsg(msg)) &&
        msg.content.transient?.display_id
      )
        this.displayIds.set(output, msg.content.transient.display_id);
    };
    let interruptDeadline: NodeJS.Timeout | undefined;
    const cancel = () => {
      // Let the kernel report KeyboardInterrupt and idle before accepting another cell.
      interruptDeadline = setTimeout(() => future.dispose(), 5000);
      void kernel.interrupt().catch(() => future.dispose());
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const { content } = await future.done;
      const result: CodeCell = {
        ...cell,
        execution_count:
          "execution_count" in content ? content.execution_count : null,
        outputs,
        metadata: {
          statigent: { status: content.status === "ok" ? "ok" : "error" },
        },
      };
      const cells = this.cells.map((c) => (c === cell ? result : c));
      if (updates.size) {
        for (const entry of cells) {
          for (const output of entry.outputs) {
            if (
              output.output_type !== "display_data" &&
              output.output_type !== "execute_result"
            )
              continue;
            const id = this.displayIds.get(output);
            const update = id && updates.get(id);
            if (update) {
              output.data = update.data;
              output.metadata = update.metadata;
            }
          }
        }
      }
      await this.save(cells);
      return detail(result);
    } finally {
      signal.removeEventListener("abort", cancel);
      kernel.iopubMessage.disconnect(onDisplayUpdate);
      clearTimeout(interruptDeadline);
      future.dispose();
      signal.throwIfAborted();
    }
  }
  private signal(signal?: AbortSignal) {
    return signal
      ? AbortSignal.any([this.lifetime.signal, signal])
      : this.lifetime.signal;
  }
  runCell(id: string, signal?: AbortSignal) {
    return this.schedule(() =>
      this.execute(this.find(id), this.signal(signal)),
    );
  }
  restartAndRunAll(signal?: AbortSignal) {
    return this.schedule(async () => {
      const stop = this.signal(signal);
      stop.throwIfAborted();
      if (this.runtime?.kernel.isDisposed) {
        await this.runtime.dispose();
        this.runtime = undefined;
      } else if (this.runtime) await this.runtime.restart();
      this.displayIds = new WeakMap();
      await this.save(
        this.cells.map((c) => ({
          ...c,
          execution_count: null,
          outputs: [],
          metadata: { statigent: { status: "unrun" } },
        })),
      );
      for (const cell of this.cells) {
        if ((await this.execute(cell, stop)).status === "error") break;
      }
      return this.cells.map(summary);
    });
  }
  async dispose() {
    this.lifetime.abort();
    await this.queue;
    await this.runtime?.dispose();
    this.runtime = undefined;
  }
}
