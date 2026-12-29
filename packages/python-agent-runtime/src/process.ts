import { spawn } from "node:child_process";
import { access, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { ModelRequest } from "./model.js";

const launcher = fileURLToPath(new URL("../python/launch.py", import.meta.url));

export interface PythonAgent {
  root: URL;
  sessionFile: string;
  setup?: string;
  workspaceScript?: URL;
  prepare?(home: string, model: string): Promise<Record<string, string>>;
}

type Request =
  | ModelRequest
  | { type: "workspace"; action: "list" | "reset" }
  | { type: "execute"; code: string; timeout?: number; textOnly?: boolean }
  | { type: "restart" };
type Event =
  | (Request & { id: number })
  | { type: "finish"; answer: string; session: unknown };

export async function runProcess(
  agent: PythonAgent,
  dir: string,
  task: {
    prompt: string;
    model: string;
    contextWindow: number;
    cwd: string;
    benchmark?: string;
  },
  signal: AbortSignal,
  handle: (request: Request, signal: AbortSignal) => Promise<unknown>,
) {
  const root = fileURLToPath(agent.root);
  const python = join(root, ".venv/bin/python");
  await access(python).catch(() => {
    throw new Error(
      `请先运行 ${agent.setup ?? `uv sync --locked --project "${root}"`}`,
    );
  });
  // 每个尝试都有独立的 HOME，不继承宿主机的模型密钥或任务工作区。
  const home = await mkdtemp(join(dir, "python-"));
  try {
    const env = await agent.prepare?.(home, task.model);
    const log = await open(join(dir, "runner.log"), "wx");
    try {
      signal.throwIfAborted();
      const child = spawn(python, ["-I", launcher, join(root, "runner.py")], {
        cwd: home,
        env: {
          HOME: home,
          ...env,
          PATH: process.env.PATH,
          LANG: "C.UTF-8",
        },
        stdio: ["pipe", log.fd, log.fd, "pipe"],
      });
      const failure = new AbortController();
      const lifecycle = AbortSignal.any([signal, failure.signal]);
      const stop = () => child.kill("SIGKILL");
      lifecycle.addEventListener("abort", stop, { once: true });
      const fail = (error: Error) => failure.abort(error);
      child.once("error", fail);
      child.once("exit", (code, signal) => {
        if (code !== 0)
          fail(
            new Error(
              `Python 智能体异常退出（${signal ?? code}），详见 sessions/runner.log`,
            ),
          );
      });
      child.stdin!.on("error", fail);
      const closed = new Promise<number | null>((resolve) =>
        child.once("close", resolve),
      );
      const requests = child.stdio[3] as Readable;
      const lines = createInterface({ input: requests });
      let finish: Extract<Event, { type: "finish" }> | undefined;
      try {
        child.stdin!.write(JSON.stringify(task) + "\n");
        for await (const line of lines) {
          lifecycle.throwIfAborted();
          const event: Event = JSON.parse(line);
          if (finish) throw new Error("Python 智能体结束后仍有请求");
          if (event.type === "finish") {
            finish = event;
            continue;
          }
          const result = await handle(event, lifecycle);
          child.stdin!.write(JSON.stringify({ id: event.id, result }) + "\n");
        }
        await closed;
        lifecycle.throwIfAborted();
        if (typeof finish?.answer !== "string")
          throw new Error(
            "Python 智能体没有返回结果，详见 sessions/runner.log",
          );
        return finish;
      } finally {
        lifecycle.removeEventListener("abort", stop);
        if (child.exitCode === null && child.signalCode === null) stop();
        await closed;
      }
    } finally {
      await log.close();
    }
  } finally {
    await rm(home, { force: true, recursive: true });
  }
}
