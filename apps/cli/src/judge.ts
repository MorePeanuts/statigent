import { appendFile, readFile, truncate } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  createPiJudgeClient,
  type JudgeCall,
  type JudgeClient,
  type JudgeUsage,
} from "benchmarks";

const configDir = fileURLToPath(new URL("../../../config/", import.meta.url));

type LoggedCall = JudgeCall & { model: string };
export type JudgeFactory = (
  onCall: (call: LoggedCall) => Promise<void>,
) => JudgeClient;

export async function createJudgeFactory(
  name: string,
  vision = false,
): Promise<JudgeFactory> {
  const runtime = await ModelRuntime.create({
    authPath: join(configDir, "auth.json"),
    modelsPath: join(configDir, "models.json"),
  });
  const separator = name.indexOf("/");
  const model = runtime.getModel(
    name.slice(0, separator),
    name.slice(separator + 1),
  );
  if (!model) throw new Error(`未找到裁判模型：${name}`);
  if (vision && !model.input.includes("image"))
    throw new Error(
      `裁判模型 ${name} 不支持图片，请通过 --judge-model 指定支持视觉输入的模型`,
    );
  return (onCall) =>
    createPiJudgeClient(
      (context, options) => runtime.completeSimple(model, context, options),
      (call) => onCall({ ...call, model: name }),
    );
}

function addUsage(total: JudgeUsage, usage: JudgeUsage) {
  total.modelCalls += usage.modelCalls;
  total.durationMs += usage.durationMs;
  for (const key of Object.keys(total.tokens) as (keyof JudgeUsage["tokens"])[])
    total.tokens[key] += usage.tokens[key];
}

export function sumJudgeUsage(usages: readonly JudgeUsage[]): JudgeUsage {
  const total: JudgeUsage = {
    modelCalls: 0,
    durationMs: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const usage of usages) addUsage(total, usage);
  return total;
}

export async function openTaskJudge(dir: string, createJudge: JudgeFactory) {
  const path = join(dir, "judge.jsonl");
  const usage = sumJudgeUsage([]);
  function record(call: LoggedCall) {
    if (call.status === "success")
      addUsage(usage, {
        modelCalls: 1,
        durationMs: call.durationMs,
        tokens: call.tokens,
      });
  }

  // 日志先于评分断点写入。补评只重放本次作答的日志，避免重复累加快照。
  const log = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (log) {
    // 异常退出可能留下未写完的最后一行。
    const end = log.lastIndexOf(0x0a) + 1;
    if (end < log.length) await truncate(path, end);
    for (const line of log.toString("utf8", 0, end).split("\n"))
      if (line) record(JSON.parse(line));
  }

  const judge = createJudge(async (call) => {
    await appendFile(path, JSON.stringify(call) + "\n");
    record(call);
  });
  return { judge, usage };
}
