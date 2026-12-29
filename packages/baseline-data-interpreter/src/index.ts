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
import { runProcess } from "./process.js";

interface Options {
  environment: TaskEnvironment;
  runDirectory: string;
  model: string;
  thinkingLevel?: ThinkingLevel;
  toolset: Toolset;
  onModelSelected(model: string): void;
  onSessionUsage(usage: SessionUsage): void;
}

export async function runAnalysis(task: string, options: Options) {
  const { environment, model, thinkingLevel } = options;
  const notebook = environment.notebook;
  if (!notebook || options.toolset !== "notebook")
    throw new Error("Data Interpreter 需要 Notebook 执行环境");
  const dir = resolve(options.runDirectory, "sessions");
  await mkdir(dir);
  const record = (entry: TrajectoryEntry) =>
    appendFile(join(dir, "trajectory.jsonl"), JSON.stringify(entry) + "\n");
  const usage = sumUsage();
  const complete = await createModelClient(model, thinkingLevel, usage);
  options.onModelSelected(model);
  try {
    const finish = await runProcess(
      dir,
      task,
      model,
      notebook.failure,
      async (request, signal) => {
        if (request.type === "model") {
          const text = await complete(request, signal);
          await record({ type: "assistant", text });
          return text;
        }
        if (request.type !== "execute")
          throw new Error("未知 Data Interpreter 请求");
        const { code, timeout } = request;
        const name = "execute_code";
        await record({ type: "toolCall", name, arguments: { code } });
        const id = await notebook.insertCell(code);
        usage.toolCalls++;
        const { status, outputs } = await notebook.runCell(id, signal, timeout);
        const content = outputs
          .map((output) => (output.type === "text" ? output.text : "[image]"))
          .join("\n");
        await record({
          type: "toolResult",
          name,
          content: status === "timeout" ? "Execution timed out" : content,
        });
        return {
          status,
          outputs: outputs.filter((output) => output.type === "text"),
        };
      },
    );
    await writeFile(
      join(dir, "plan.json"),
      JSON.stringify(finish.plan, null, 2) + "\n",
    );
    return finish.answer;
  } finally {
    options.onSessionUsage(usage);
  }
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
