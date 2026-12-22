import { KernelMessage } from "@jupyterlab/services";
import { randomUUID } from "node:crypto";
import { link, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type startJupyter, waitForExecution } from "./jupyter.js";

export const cellTimeout = { minimum: 1, maximum: 1800, default: 300 } as const;

function checkTimeout(seconds: number) {
  const { minimum, maximum } = cellTimeout;
  if (!Number.isInteger(seconds) || seconds < minimum || seconds > maximum)
    throw new RangeError(
      `Timeout must be an integer from ${minimum} to ${maximum} seconds.`,
    );
}

export type KernelState =
  "not_started" | "ready" | "state_lost" | "unavailable";

/** 单元格 ID 在编辑或插入其他单元格后保持稳定。 */
export interface NotebookCellSummary {
  id: string;
  firstLine: string;
  status: "unrun" | "modified" | "ok" | "error" | "timeout";
  possiblyStale: boolean;
  executionCount: number | null;
  outputPreview: string;
}

/** 保留文本的 Jupyter 输出类型，便于调用方区分日志、计算结果和异常。 */
export type NotebookOutput =
  | { type: "text"; kind: Output["output_type"]; text: string }
  | { type: "image"; mimeType: "image/png" | "image/jpeg"; data: string }; // base64

export interface NotebookCell extends NotebookCellSummary {
  source: string;
  /** 按产生顺序返回上次执行的完整输出视图，由调用方决定如何展示。 */
  outputs: NotebookOutput[];
  /** 该次执行超时后的处理结果，保留在历史记录中。 */
  timeout?: { seconds: number; kernelRestarted: boolean };
}

/** 连续执行遇到首个异常即停止。executed 包含报错的单元格。 */
export interface NotebookRun {
  total: number;
  executed: number;
  last?: NotebookCell;
}

/** 对任务工作区中同一份 notebook 的操作。文档和内核的生命周期由环境管理。 */
export interface NotebookOperations {
  readonly kernelState: KernelState;
  /** 内核无法启动或恢复时通知调用方结束任务。 */
  readonly failure: AbortSignal;
  listCells(): Promise<NotebookCellSummary[]>;
  getCell(id: string): Promise<NotebookCell>;
  /** 默认在末尾添加，返回新 ID。 */
  insertCell(source: string, afterId?: string): Promise<string>;
  /** 精确替换唯一匹配的源码片段，保留上次执行结果。 */
  editCell(id: string, oldText: string, newText: string): Promise<void>;
  /** 先校验全部 ID，再一次性删除，保留内核中已有的变量。 */
  deleteCells(ids: readonly string[]): Promise<void>;
  /** Python 异常作为单元格输出返回，调用失败或取消则拒绝 Promise。 */
  runCell(
    id: string,
    signal?: AbortSignal,
    timeoutSeconds?: number,
  ): Promise<NotebookCell>;
  /** 保留当前内核，从指定单元格开始，按文档顺序执行到末尾。 */
  runBelow(
    id: string,
    signal?: AbortSignal,
    timeoutSeconds?: number,
  ): Promise<NotebookRun>;
  /** 清空内核和旧输出，默认按文档顺序重新执行全部单元格。 */
  restartKernel(
    runAll?: boolean,
    signal?: AbortSignal,
    timeoutSeconds?: number,
  ): Promise<NotebookRun>;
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
  metadata: {
    statigent: {
      status: NotebookCellSummary["status"];
      possiblyStale?: boolean;
      timeout?: NotebookCell["timeout"];
    };
  };
  source: string;
  execution_count: number | null;
  outputs: Output[];
}

function outputView(output: Output): NotebookOutput {
  if (output.output_type === "stream")
    return { type: "text", kind: "stream", text: output.text };
  if (output.output_type === "error")
    return {
      type: "text",
      kind: "error",
      text: output.traceback.join("\n") || `${output.ename}: ${output.evalue}`,
    };
  for (const mimeType of ["image/png", "image/jpeg"] as const) {
    const data = output.data[mimeType];
    if (typeof data === "string") return { type: "image", mimeType, data };
  }
  const plain = output.data["text/plain"];
  return {
    type: "text",
    kind: output.output_type,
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
    possiblyStale: cell.metadata.statigent.possiblyStale ?? false,
    executionCount: cell.execution_count,
    outputPreview:
      preview?.type === "image"
        ? "[image]"
        : (preview?.text.slice(0, 240) ?? ""),
  };
}

function detail(cell: CodeCell): NotebookCell {
  return {
    ...summary(cell),
    source: cell.source,
    outputs: cell.outputs.map(outputView),
    timeout: cell.metadata.statigent.timeout,
  };
}

/** A document-order warning only. Do not guess dependencies from Python source. */
function markStale(cells: CodeCell[], from: number) {
  return cells.map((cell, i) => {
    const info = cell.metadata.statigent;
    if (i < from || info.status === "unrun" || info.possiblyStale) return cell;
    return {
      ...cell,
      metadata: { statigent: { ...info, possiblyStale: true } },
    };
  });
}

/** One task owns this document. Serialize operations across all agents sharing the environment. */
export class NotebookSession implements NotebookOperations {
  private cells: CodeCell[] = [];
  private nextCellId = 1;
  private saved = false;
  private queue: Promise<void> = Promise.resolve();
  private lifetime = new AbortController();
  private fatal = new AbortController();
  readonly failure = this.fatal.signal;
  private runtime?: Runtime;
  private displayIds = new WeakMap<Output, string>();
  constructor(
    private workspace: string,
    private start: (signal: AbortSignal) => Promise<Runtime>,
  ) {}

  get kernelState(): KernelState {
    if (this.failure.aborted || this.lifetime.signal.aborted)
      return "unavailable";
    if (!this.runtime) return "not_started";
    return this.runtime.stateLost ? "state_lost" : "ready";
  }

  private async prepareKernel(signal: AbortSignal, restart = false) {
    signal.throwIfAborted();
    this.failure.throwIfAborted();
    try {
      if (restart && this.runtime?.kernel.isDisposed) {
        await this.runtime.dispose();
        this.runtime = undefined;
      }
      if (!this.runtime) this.runtime = await this.start(signal);
      else if (restart) await this.runtime.restart(signal);
    } catch (cause) {
      signal.throwIfAborted();
      const error = new Error(
        `Jupyter kernel ${restart ? "recovery" : "startup"} failed: ${cause}`,
        { cause },
      );
      this.fatal.abort(error);
      throw error;
    }
    signal.throwIfAborted();
    if (this.runtime.stateLost)
      throw new Error(
        "The kernel lost its state. Use restart_kernel to rebuild it.",
      );
    return this.runtime;
  }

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
      const id = `c${this.nextCellId++}`;
      const cells = this.cells.slice();
      cells.splice(at, 0, {
        id,
        source,
        cell_type: "code",
        execution_count: null,
        outputs: [],
        metadata: { statigent: { status: "unrun" } },
      });
      await this.save(markStale(cells, at + 1));
      return id;
    });
  }
  editCell(id: string, oldText: string, newText: string) {
    return this.schedule(async () => {
      const cell = this.find(id);
      const start = cell.source.indexOf(oldText);
      if (start < 0)
        throw new Error(
          `No exact match in cell ${id}. Check the source and whitespace.`,
        );
      if (start !== cell.source.lastIndexOf(oldText))
        throw new Error(
          `Multiple matches in cell ${id}. Include more surrounding text.`,
        );
      const source =
        cell.source.slice(0, start) +
        newText +
        cell.source.slice(start + oldText.length);
      const status =
        cell.metadata.statigent.status === "unrun" ? "unrun" : "modified";
      const index = this.cells.indexOf(cell);
      const cells = markStale(this.cells, index + 1);
      cells[index] = { ...cell, source, metadata: { statigent: { status } } };
      await this.save(cells);
    });
  }
  deleteCells(ids: readonly string[]) {
    return this.schedule(async () => {
      const targets = new Set(ids);
      if (!targets.size) throw new Error("Provide at least one cell ID.");
      if (targets.size !== ids.length) throw new Error("Duplicate cell IDs.");
      for (const id of targets) this.find(id);
      const first = this.cells.findIndex((cell) => targets.has(cell.id));
      await this.save(
        markStale(
          this.cells.filter((cell) => !targets.has(cell.id)),
          first,
        ),
      );
    });
  }
  private async execute(
    cell: CodeCell,
    signal: AbortSignal,
    timeoutSeconds: number,
  ) {
    const runtime = await this.prepareKernel(signal);
    signal.throwIfAborted();
    const index = this.cells.indexOf(cell);
    const kernel = runtime.kernel;
    const future = kernel.requestExecute({
      code: cell.source,
      allow_stdin: false,
    });
    let outputs: Output[] = [];
    let executionCount: number | null = null;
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
      if (KernelMessage.isExecuteInputMsg(msg)) {
        executionCount = msg.content.execution_count;
        return;
      }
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
    try {
      const { reply, timedOut, restart } = await waitForExecution(
        future,
        runtime.interrupt,
        timeoutSeconds,
        signal,
      );
      const content = reply?.content;
      const result: CodeCell = {
        ...cell,
        execution_count:
          content && "execution_count" in content
            ? content.execution_count
            : executionCount,
        outputs,
        metadata: {
          statigent: timedOut
            ? {
                status: "timeout",
                timeout: { seconds: timeoutSeconds, kernelRestarted: false },
              }
            : { status: content?.status === "ok" ? "ok" : "error" },
        },
      };
      // Rerunning a downstream cell alone can still use an old upstream value.
      if (
        result.metadata.statigent.status === "ok" &&
        cell.metadata.statigent.possiblyStale &&
        this.cells
          .slice(0, index)
          .some(
            ({ metadata: { statigent } }) =>
              statigent.status === "modified" ||
              statigent.status === "unrun" ||
              statigent.possiblyStale,
          )
      )
        result.metadata.statigent.possiblyStale = true;
      const cells = markStale(this.cells, restart ? 0 : index + 1);
      cells[index] = result;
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
      if (restart && !this.lifetime.signal.aborted) {
        // Even a cancelled caller must not leave a busy kernel for the next caller.
        try {
          await this.prepareKernel(this.lifetime.signal, true);
        } catch (error) {
          await this.save(cells);
          throw error;
        }
        const timeout = result.metadata.statigent.timeout;
        if (timeout) timeout.kernelRestarted = true;
        this.displayIds = new WeakMap();
      }
      await this.save(cells);
      return detail(result);
    } catch (error) {
      if (this.kernelState === "state_lost") {
        const cells = markStale(this.cells, 0);
        cells[index] = {
          ...cell,
          execution_count: executionCount,
          outputs,
          metadata: { statigent: { status: "error" } },
        };
        await this.save(cells);
        throw new Error(
          `Kernel state lost while executing cell ${cell.id}. Use restart_kernel before running more cells.`,
          { cause: error },
        );
      }
      throw error;
    } finally {
      kernel.iopubMessage.disconnect(onDisplayUpdate);
      signal.throwIfAborted();
    }
  }
  private signal(signal?: AbortSignal) {
    return signal
      ? AbortSignal.any([this.lifetime.signal, signal])
      : this.lifetime.signal;
  }
  runCell(
    id: string,
    signal?: AbortSignal,
    timeoutSeconds: number = cellTimeout.default,
  ) {
    return this.schedule(() => {
      checkTimeout(timeoutSeconds);
      return this.execute(this.find(id), this.signal(signal), timeoutSeconds);
    });
  }
  private async executeFrom(
    start: number,
    signal: AbortSignal,
    timeoutSeconds: number,
  ): Promise<NotebookRun> {
    const run: NotebookRun = { total: this.cells.length - start, executed: 0 };
    for (let i = start; i < this.cells.length; i++) {
      run.last = await this.execute(this.cells[i], signal, timeoutSeconds);
      run.executed++;
      if (run.last.status !== "ok") break;
    }
    return run;
  }
  runBelow(
    id: string,
    signal?: AbortSignal,
    timeoutSeconds: number = cellTimeout.default,
  ) {
    return this.schedule(() => {
      checkTimeout(timeoutSeconds);
      return this.executeFrom(
        this.cells.indexOf(this.find(id)),
        this.signal(signal),
        timeoutSeconds,
      );
    });
  }
  restartKernel(
    runAll = true,
    signal?: AbortSignal,
    timeoutSeconds: number = cellTimeout.default,
  ) {
    return this.schedule(async () => {
      if (runAll) checkTimeout(timeoutSeconds);
      const stop = this.signal(signal);
      stop.throwIfAborted();
      if (this.runtime) await this.prepareKernel(stop, true);
      this.displayIds = new WeakMap();
      await this.save(
        this.cells.map((c) => ({
          ...c,
          execution_count: null,
          outputs: [],
          metadata: { statigent: { status: "unrun" } },
        })),
      );
      if (!runAll) return { total: this.cells.length, executed: 0 };
      return this.executeFrom(0, stop, timeoutSeconds);
    });
  }
  async dispose() {
    this.lifetime.abort();
    await this.queue;
    await this.runtime?.dispose();
    this.runtime = undefined;
  }
}
