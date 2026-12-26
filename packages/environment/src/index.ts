import type { NotebookOperations } from "./notebook.js";

export { createLocalEnvironment } from "./local.js";

export { createDockerEnvironment } from "./docker.js";

export interface Command {
  readonly executable: string;
  readonly args: readonly string[];
}

export interface CommandResult {
  readonly exitCode: number;
}

export interface ExecOptions {
  signal?: AbortSignal;
  onData: (chunk: Uint8Array) => void;
}

/** 文件路径相对于任务工作区根目录。 */
export interface TaskEnvironment {
  /** 工具进程看到的工作目录。 */
  readonly cwd: string;
  /** 宿主机保存会话与评分记录的任务目录。 */
  readonly hostWorkspaceDir: string;
  /** 创建环境时显式启用 notebook 后可用，资源随任务环境一起释放。 */
  readonly notebook?: NotebookOperations;
  access(path: string, mode: "read" | "edit"): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  readChunks(path: string, signal?: AbortSignal): AsyncIterable<Uint8Array>;
  writeFile(path: string, content: Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  exec(command: Command, options: ExecOptions): Promise<CommandResult>;
  dispose(): Promise<void>;
}

export {
  checkTimeout,
  executionTimeout,
  executionTimeout as cellTimeout,
} from "./timeout.js";
export type {
  KernelState,
  NotebookOperations,
  NotebookCellSummary,
  NotebookCell,
  NotebookOutput,
  NotebookRun,
} from "./notebook.js";
