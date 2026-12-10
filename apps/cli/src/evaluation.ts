import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Benchmark, BenchmarkTask, TaskResult } from "benchmarks";
import { createDockerEnvironment, createLocalEnvironment } from "environment";
import { runAnalysis, type SessionUsage, type Toolset } from "pi-baseline";

export interface RunPlan {
  version: 1;
  benchmark: string;
  revision: string;
  cacheDir: string;
  requestedModel: string | null;
  model: string;
  agent: string;
  toolset: Toolset;
  environment: "local" | "docker";
  singleTask: boolean;
  tasks: { id: string; attempt: number }[];
}

type Adapter = Benchmark<unknown, unknown, unknown>;
interface SessionRecord {
  model: string | null;
  usage: SessionUsage | null;
  answer: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

type Terminal = SessionRecord & TaskResult<unknown>;
type RecordOnDisk =
  Terminal | (SessionRecord & { status: "answered"; taskId: string });

export async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeJson(path: string, value: unknown) {
  const tmp = path + "." + randomUUID() + ".tmp";
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  await rename(tmp, path);
}

// SQLite 的独占锁由操作系统在进程退出时释放，包括 SIGKILL。
export async function withRunLock(dir: string, action: () => Promise<void>) {
  const lock = new DatabaseSync(join(dir, ".eval-lock.sqlite"));
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5)
        throw new Error("另一个 eval 进程正在使用此目录");
      throw error;
    }
    await action();
  } finally {
    lock.close();
  }
}

async function runAttempt(
  dir: string,
  plan: RunPlan,
  task: BenchmarkTask<unknown>,
): Promise<RecordOnDisk> {
  const start = Date.now();
  const session: SessionRecord = {
    model: null,
    usage: null,
    startedAt: new Date(start).toISOString(),
    finishedAt: "",
    durationMs: 0,
    answer: null,
  };
  const create =
    plan.environment === "docker"
      ? createDockerEnvironment
      : createLocalEnvironment;
  let environment;
  let outcome: TaskResult<unknown> | { status: "answered"; taskId: string };
  try {
    environment = await create({
      directory: dir,
      files: task.input.files,
      notebook: plan.toolset === "notebook",
      cleanupInputsOnDispose: true,
    });
    session.answer = await runAnalysis(task.input.prompt, {
      environment,
      model: plan.model,
      toolset: plan.toolset,
      onModelSelected(model) {
        session.model = model;
      },
      onSessionUsage(usage) {
        session.usage = usage;
      },
    });
    outcome = { taskId: task.id, status: "answered" };
  } catch (error) {
    outcome = {
      taskId: task.id,
      status: "failed",
      stage: "run",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  try {
    const now = Date.now();
    const record = {
      ...session,
      ...outcome,
      finishedAt: new Date(now).toISOString(),
      durationMs: now - start,
    };
    // 先保存回答；即使清理环境或评分中断，也可以直接补评。
    await writeJson(join(dir, "result.json"), record);
    return record;
  } finally {
    await environment?.dispose();
  }
}

async function gradeAnswer(
  path: string,
  benchmark: Adapter,
  task: BenchmarkTask<unknown>,
  session: SessionRecord,
): Promise<Terminal> {
  const start = Date.now();
  let outcome: TaskResult<unknown>;
  try {
    const grade = await benchmark.grade(task, { answer: session.answer! });
    outcome = { taskId: task.id, status: "graded", grade };
  } catch (error) {
    outcome = {
      taskId: task.id,
      status: "failed",
      stage: "grade",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const now = Date.now();
  const record = {
    model: session.model,
    usage: session.usage,
    answer: session.answer,
    startedAt: session.startedAt,
    finishedAt: new Date(now).toISOString(),
    durationMs: session.durationMs + (now - start),
    ...outcome,
  };
  await writeJson(path, record);
  return record;
}

function summarizeUsage(results: readonly Terminal[]) {
  const total = {
    tasksWithUsage: 0,
    modelCalls: 0,
    toolCalls: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const { status, usage } of results) {
    if (status !== "graded" || !usage) continue;
    total.tasksWithUsage++;
    total.modelCalls += usage.modelCalls;
    total.toolCalls += usage.toolCalls;
    for (const key of Object.keys(
      total.tokens,
    ) as (keyof SessionUsage["tokens"])[])
      total.tokens[key] += usage.tokens[key];
  }
  return total;
}

function attemptDirectory(
  root: string,
  plan: RunPlan,
  index: number,
  attempt: number,
) {
  const taskDir = `task-${index + 1}`;
  if (attempt <= 1) return plan.singleTask ? root : join(root, taskDir);
  return join(root, "retries", taskDir, `attempt-${attempt}`);
}

export async function executeRun(
  root: string,
  plan: RunPlan,
  benchmark: Adapter,
  tasks: readonly BenchmarkTask<unknown>[],
  selected: ReadonlySet<string>,
) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const results: Terminal[] = [];
  let invalidatedSummary = false;
  for (const [index, entry] of plan.tasks.entries()) {
    const task = byId.get(entry.id);
    if (!task) throw new Error(`当前数据集中没有题号 ${entry.id}`);
    let dir = attemptDirectory(root, plan, index, entry.attempt);
    let record = entry.attempt
      ? await readJson<RecordOnDisk>(join(dir, "result.json"))
      : undefined;
    if (record && record.taskId !== entry.id)
      throw new Error(`结果与题号不匹配：${dir}`);
    if (selected.has(entry.id) && record?.status !== "graded") {
      if (!invalidatedSummary) {
        await rm(join(root, "summary.json"), { force: true });
        invalidatedSummary = true;
      }
      if (record?.answer == null) {
        entry.attempt++;
        await writeJson(join(root, "run.json"), plan);
        dir = attemptDirectory(root, plan, index, entry.attempt);
        await mkdir(dir, { recursive: true });
        record = await runAttempt(dir, plan, task);
      }
      if (record.answer !== null)
        record = await gradeAnswer(
          join(dir, "result.json"),
          benchmark,
          task,
          record,
        );
      console.error(
        `[${index + 1}/${plan.tasks.length}] ${benchmark.id} #${entry.id}  ${record.status}  ${dir}`,
      );
    }
    if (record && record.status !== "answered") results.push(record);
  }
  const pending = plan.tasks.length - results.length;
  const summary = {
    benchmark: plan.benchmark,
    agent: plan.agent,
    toolset: plan.toolset,
    environment: plan.environment,
    requestedModel: plan.requestedModel,
    model: plan.model,
    planned: plan.tasks.length,
    pending,
    scores: pending ? null : benchmark.summarize(results),
    usage: summarizeUsage(results),
  };
  await writeJson(join(root, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (pending || results.some((r) => r.status === "failed"))
    process.exitCode = 1;
}
