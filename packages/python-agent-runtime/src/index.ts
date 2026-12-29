import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  sumUsage,
  type SessionUsage,
  type ThinkingLevel,
  type Toolset,
} from "agent-runtime";
import type { TrajectoryEntry } from "benchmarks";
import type { TaskEnvironment } from "environment";
import { createModelClient } from "./model.js";
import { runProcess, type PythonAgent } from "./process.js";

interface Options {
  environment: TaskEnvironment;
  benchmark?: string;
  runDirectory: string;
  model: string;
  thinkingLevel?: ThinkingLevel;
  toolset: Toolset;
  onModelSelected(model: string): void;
  onSessionUsage(usage: SessionUsage): void;
}

export function createPythonAgent(agent: PythonAgent) {
  return async function runAnalysis(task: string, options: Options) {
    const { environment, model, thinkingLevel } = options;
    const notebook = environment.notebook;
    if (!notebook || options.toolset !== "notebook")
      throw new Error("Python 智能体需要 Notebook 执行环境");
    const dir = resolve(options.runDirectory, "sessions");
    await mkdir(dir);
    const record = (entry: TrajectoryEntry) =>
      appendFile(join(dir, "trajectory.jsonl"), JSON.stringify(entry) + "\n");
    const usage = sumUsage();
    const { complete, contextWindow } = await createModelClient(
      model,
      thinkingLevel,
      usage,
    );
    options.onModelSelected(model);
    try {
      const finish = await runProcess(
        agent,
        dir,
        {
          prompt: task,
          model,
          contextWindow,
          cwd: environment.cwd,
          benchmark: options.benchmark,
        },
        notebook.failure,
        async (request, signal) => {
          if (request.type === "workspace" && agent.workspaceScript) {
            // 只运行适配器随包提供的固定脚本，在任务环境内查询或恢复工作区。
            const script = await readFile(agent.workspaceScript, "utf8");
            const chunks: Uint8Array[] = [];
            const { exitCode } = await environment.exec(
              {
                executable: "python",
                args: ["-I", "-c", script, request.action],
              },
              { signal, onData: (chunk) => chunks.push(chunk) },
            );
            const output = Buffer.concat(chunks).toString("utf8");
            if (exitCode !== 0) throw new Error(`工作区操作失败：${output}`);
            return output;
          }
          if (request.type === "model") {
            const reply = await complete(request, signal);
            await record({ type: "assistant", text: reply.text });
            return reply;
          }
          if (request.type === "restart") {
            const name = "restart_kernel";
            await record({ type: "toolCall", name, arguments: {} });
            usage.toolCalls++;
            await notebook.restartKernel(false, signal);
            await record({
              type: "toolResult",
              name,
              content: "Kernel restarted",
            });
            return null;
          }
          if (request.type !== "execute")
            throw new Error("未知 Python 智能体请求");
          const { code, timeout } = request;
          const name = "execute_code";
          await record({ type: "toolCall", name, arguments: { code } });
          const id = await notebook.insertCell(code);
          usage.toolCalls++;
          const { status, outputs } = await notebook.runCell(
            id,
            signal,
            timeout,
          );
          const content = outputs
            .map((output) => (output.type === "text" ? output.text : "[image]"))
            .join("\n");
          await record({
            type: "toolResult",
            name,
            content: status === "timeout" ? "Execution timed out" : content,
          });
          if (request.textOnly) return { status, content };
          return {
            status,
            outputs: outputs.filter((output) => output.type === "text"),
          };
        },
      );
      await writeFile(
        join(dir, agent.sessionFile),
        JSON.stringify(finish.session, null, 2) + "\n",
      );
      return finish.answer;
    } finally {
      options.onSessionUsage(usage);
    }
  };
}

export async function readTrajectory(
  directory: string,
): Promise<TrajectoryEntry[]> {
  const log = await readFile(
    join(directory, "sessions", "trajectory.jsonl"),
    "utf8",
  );
  return log
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
