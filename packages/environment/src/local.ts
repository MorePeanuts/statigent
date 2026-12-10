import { createConnection } from "node:net";
import { NotebookSession } from "./notebook.js";
import { startJupyter } from "./jupyter.js";
import { spawn } from "node:child_process";
import { constants, createReadStream } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { constants as osConstants } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command, CommandResult, TaskEnvironment } from "./index.js";
import {
  createWorkspaceDirectory,
  workspacePath,
  prepareInputs,
  type WorkspaceOptions,
} from "./workspace.js";

interface LocalOptions extends WorkspaceOptions {
  cleanupInputsOnDispose?: boolean;
  beforeExec?: (command: Command) => void | Promise<void>;
}

export async function createLocalEnvironment(
  options: LocalOptions = {},
): Promise<TaskEnvironment> {
  const venv = fileURLToPath(
    new URL("../../../runtime/python/.venv", import.meta.url),
  );
  const bin = join(venv, "bin");
  try {
    await access(join(bin, "python"), constants.X_OK);
  } catch (cause) {
    throw new Error(
      "任务 Python 解释器不可用，请在仓库根目录运行 uv sync --locked --project runtime/python",
      { cause },
    );
  }
  const env = {
    ...process.env,
    PYTHONHOME: undefined,
    VIRTUAL_ENV: venv,
    PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter),
  };
  const cwd = await createWorkspaceDirectory(options);
  const temporary = options.directory === undefined;
  const lifetime = new AbortController();
  const pending = new Set<Promise<unknown>>();
  let disposal: Promise<void> | undefined;

  function checkedPath(path: string) {
    lifetime.signal.throwIfAborted();
    return workspacePath(cwd, path);
  }
  let removeCopiedInputs;
  try {
    removeCopiedInputs = await prepareInputs(
      cwd,
      options.files ?? [],
      (file, path) => copyFile(file.sourcePath, path, constants.COPYFILE_EXCL),
    );
  } catch (error) {
    if (temporary) await rm(cwd, { recursive: true, force: true });
    throw error;
  }

  let runtimeDir: string | undefined;
  const notebook = options.notebook
    ? new NotebookSession(cwd, async (signal) => {
        runtimeDir ??= await mkdtemp("/tmp/statigent-jupyter-");
        return startJupyter(
          environment,
          runtimeDir,
          (client, path) => {
            const upstream = createConnection(path);
            upstream.on("error", () => client.destroy());
            upstream.once("close", () => client.destroy());
            client.once("close", () => upstream.destroy());
            client.pipe(upstream).pipe(client);
          },
          signal,
        );
      })
    : undefined;
  const environment: TaskEnvironment = {
    notebook,
    cwd,
    hostWorkspaceDir: cwd,
    async access(path, mode) {
      await access(
        await checkedPath(path),
        mode === "edit" ? constants.R_OK | constants.W_OK : constants.R_OK,
      );
    },
    async readFile(path) {
      return readFile(await checkedPath(path));
    },
    async *readChunks(path, signal) {
      yield* createReadStream(await checkedPath(path), { signal });
    },
    async writeFile(path, content) {
      await writeFile(await checkedPath(path), content);
    },
    async mkdir(path) {
      await mkdir(await checkedPath(path), { recursive: true });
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
        env,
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
      return (disposal ??= (notebook?.dispose() ?? Promise.resolve()).finally(
        async () => {
          lifetime.abort();
          await Promise.allSettled(pending);
          if (runtimeDir)
            await rm(runtimeDir, { recursive: true, force: true });
          if (temporary) await rm(cwd, { recursive: true, force: true });
          else if (options.cleanupInputsOnDispose) await removeCopiedInputs();
        },
      ));
    },
  };
  return environment;
}
