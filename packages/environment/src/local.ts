import { spawn } from "node:child_process";
import { constants, createReadStream } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { constants as osConstants, tmpdir } from "node:os";
import { isAbsolute, join, normalize, sep } from "node:path";
import type { Command, CommandResult, TaskEnvironment } from "./index.js";

interface LocalOptions {
  /** 使用已有目录时保留文件；省略时创建任务专用的临时目录。 */
  directory?: string;
  beforeExec?: (command: Command) => void | Promise<void>;
}

export async function createLocalEnvironment(
  options: LocalOptions = {},
): Promise<TaskEnvironment> {
  const temporary = options.directory === undefined;
  const cwd = await realpath(
    options.directory ?? (await mkdtemp(join(tmpdir(), "statigent-"))),
  );
  if (!(await stat(cwd)).isDirectory()) throw new Error("任务工作区必须是目录");

  const lifetime = new AbortController();
  const pending = new Set<Promise<unknown>>();
  let disposal: Promise<void> | undefined;

  async function workspacePath(path: string): Promise<string> {
    lifetime.signal.throwIfAborted();
    const parts = normalize(path).split(sep);
    if (isAbsolute(path) || parts[0] === "..")
      throw new Error("路径超出任务工作区");
    let current = cwd;
    for (const part of parts) {
      current = join(current, part);
      const entry = await lstat(current).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (entry?.isSymbolicLink())
        throw new Error("工作区文件操作不支持符号链接");
    }
    return current;
  }

  return {
    cwd,
    async access(path, mode) {
      await access(
        await workspacePath(path),
        mode === "edit" ? constants.R_OK | constants.W_OK : constants.R_OK,
      );
    },
    async readFile(path) {
      return readFile(await workspacePath(path));
    },
    async *readChunks(path, signal) {
      yield* createReadStream(await workspacePath(path), { signal });
    },
    async writeFile(path, content) {
      await writeFile(await workspacePath(path), content);
    },
    async mkdir(path) {
      await mkdir(await workspacePath(path), { recursive: true });
    },
    async exec(command, { signal, onData }) {
      const stop = signal
        ? AbortSignal.any([signal, lifetime.signal])
        : lifetime.signal;
      stop.throwIfAborted();
      await options.beforeExec?.(command);
      stop.throwIfAborted();
      const child = spawn(command.executable, command.args, {
        cwd,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const result = new Promise<CommandResult>((resolve, reject) => {
        function killGroup() {
          if (!child.pid) return;
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH")
              reject(error);
          }
        }
        stop.addEventListener("abort", killGroup, { once: true });
        child.stdout.on("data", onData);
        child.stderr.on("data", onData);
        child.once("error", reject);
        child.once("close", (code, termination) => {
          stop.removeEventListener("abort", killGroup);
          killGroup();
          if (stop.aborted) reject(stop.reason);
          else
            resolve({
              exitCode:
                code ??
                (termination ? 128 + osConstants.signals[termination] : 1),
            });
        });
      });
      pending.add(result);
      try {
        return await result;
      } finally {
        pending.delete(result);
      }
    },
    dispose() {
      lifetime.abort();
      return (disposal ??= Promise.allSettled(pending).then(async () => {
        if (temporary) await rm(cwd, { recursive: true, force: true });
      }));
    },
  };
}
