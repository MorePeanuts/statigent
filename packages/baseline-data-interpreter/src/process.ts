import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { ModelRequest } from "./model.js";

const root = fileURLToPath(new URL("../python/", import.meta.url));
type Request =
  ModelRequest | { type: "execute"; code: string; timeout: number };
type Event =
  | (Request & { id: number })
  | { type: "finish"; answer: string; plan: unknown };

export async function runProcess(
  dir: string,
  prompt: string,
  model: string,
  signal: AbortSignal,
  handle: (request: Request, signal: AbortSignal) => Promise<unknown>,
) {
  const python = join(root, ".venv/bin/python");
  await access(python).catch(() => {
    throw new Error(
      "请先运行 uv sync --locked --project packages/baseline-data-interpreter/python",
    );
  });
  // MetaGPT 导入时就读取配置并创建工作目录，不能和任务容器或其他题目共用。
  const home = await mkdtemp(join(dir, "metagpt-"));
  try {
    await mkdir(join(home, "config"));
    await writeFile(
      join(home, "config/config2.yaml"),
      JSON.stringify({ llm: { api_type: "openai", model, api_key: "unused" } }),
    );
    const log = await open(join(dir, "runner.log"), "wx");
    try {
      signal.throwIfAborted();
      const child = spawn(python, ["-I", join(root, "runner.py")], {
        cwd: home,
        env: {
          HOME: home,
          METAGPT_PROJECT_ROOT: home,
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
              `Data Interpreter 异常退出（${signal ?? code}），详见 runner.log`,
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
        child.stdin!.write(JSON.stringify({ prompt }) + "\n");
        for await (const line of lines) {
          lifecycle.throwIfAborted();
          const event: Event = JSON.parse(line);
          if (finish) throw new Error("Data Interpreter 结束后仍有请求");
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
          throw new Error("Data Interpreter 没有返回结果，详见 runner.log");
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
