import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Benchmark,
  BenchmarkTask,
  JudgeClient,
  TaskResult,
} from "benchmarks";
import { createDockerEnvironment, createLocalEnvironment } from "environment";
import {
  readTrajectory,
  runAnalysis,
  type SessionUsage,
  type ThinkingLevel,
  type Toolset,
} from "pi-baseline";

export interface RunPlan {
  version: 1;
  benchmark: string;
  revision: string;
  judgeModel?: string;
  cacheDir: string;
  requestedModel: string | null;
  thinkingLevel?: ThinkingLevel;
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
  checkpoints?: Record<string, unknown>;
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
      thinkingLevel: plan.thinkingLevel,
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
  dir: string,
  environment: RunPlan["environment"],
  benchmark: Adapter,
  task: BenchmarkTask<unknown>,
  session: SessionRecord,
  judge?: JudgeClient,
): Promise<Terminal> {
  const start = Date.now();
  let outcome: TaskResult<unknown>;
  const checkpoints = { ...session.checkpoints };
  try {
    const grade = await benchmark.grade(
      task,
      {
        answer: session.answer!,
        workspaceDir: environment === "docker" ? join(dir, "workspace") : dir,
        readTrajectory: () => readTrajectory(dir),
      },
      {
        judge,
        checkpoint: {
          previous: checkpoints,
          async save(key, value) {
            checkpoints[key] = value;
            // 评分中断时保留已完成的步骤，重启作答则使用新的尝试目录。
            await writeJson(join(dir, "result.json"), {
              model: session.model,
              usage: session.usage,
              answer: session.answer,
              startedAt: session.startedAt,
              finishedAt: session.finishedAt,
              durationMs: session.durationMs,
              status: "answered",
              taskId: task.id,
              checkpoints,
            });
          },
        },
      },
    );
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
    ...(outcome.status === "failed" && Object.keys(checkpoints).length
      ? { checkpoints }
      : {}),
    ...outcome,
  };
  await writeJson(join(dir, "result.json"), record);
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

interface QueuedTask {
  index: number;
  task: BenchmarkTask<unknown>;
  record?: RecordOnDisk;
}

async function evaluateTask(
  dir: string,
  plan: RunPlan,
  benchmark: Adapter,
  { task, record }: QueuedTask,
  judge?: JudgeClient,
): Promise<Terminal> {
  if (record?.answer == null) {
    await mkdir(dir, { recursive: true });
    record = await runAttempt(dir, plan, task);
  }
  if (record.answer !== null)
    return gradeAnswer(dir, plan.environment, benchmark, task, record, judge);
  if (record.status === "failed") return record;
  throw new Error(`题号 ${task.id} 缺少会话回答`);
}

export async function executeRun(
  root: string,
  plan: RunPlan,
  benchmark: Adapter,
  tasks: readonly BenchmarkTask<unknown>[],
  selected: ReadonlySet<string>,
  concurrency: number,
  judge?: JudgeClient,
) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const byIndex: (Terminal | undefined)[] = [];
  const queue: QueuedTask[] = [];
  for (const [index, entry] of plan.tasks.entries()) {
    const task = byId.get(entry.id);
    if (!task) throw new Error(`当前数据集中没有题号 ${entry.id}`);
    const dir = attemptDirectory(root, plan, index, entry.attempt);
    const record = entry.attempt
      ? await readJson<RecordOnDisk>(join(dir, "result.json"))
      : undefined;
    if (record && record.taskId !== entry.id)
      throw new Error(`结果与题号不匹配：${dir}`);
    if (selected.has(entry.id) && record?.status !== "graded")
      queue.push({ index, task, record });
    else if (record && record.status !== "answered") byIndex[index] = record;
  }

  if (queue.length) await rm(join(root, "summary.json"), { force: true });
  const active = new Set<Promise<void>>();
  const errors: unknown[] = [];
  let completed = 0;
  try {
    for (const job of queue) {
      if (active.size >= concurrency) await Promise.race(active);
      if (errors.length) break;
      const entry = plan.tasks[job.index];
      // 只有调度器写入计划，尝试编号落盘后才启动对应会话。
      if (job.record?.answer == null) {
        entry.attempt++;
        await writeJson(join(root, "run.json"), plan);
        if (errors.length) break;
      }
      const dir = attemptDirectory(root, plan, job.index, entry.attempt);
      const running = evaluateTask(dir, plan, benchmark, job, judge)
        .then((result) => {
          byIndex[job.index] = result;
          console.error(
            `[${++completed}/${queue.length}] ${benchmark.id} #${entry.id}  ${result.status}  ${dir}`,
          );
        })
        .catch((error: unknown) => {
          errors.push(error);
        })
        .finally(() => {
          active.delete(running);
        });
      active.add(running);
    }
  } finally {
    // 等待已启动的题目保存结果并清理环境，再释放整场评测的锁。
    await Promise.all(active);
  }
  if (errors.length) throw errors[0];
  const results = byIndex.filter((result): result is Terminal => !!result);
  const pending = plan.tasks.length - results.length;
  const summary = {
    benchmark: plan.benchmark,
    agent: plan.agent,
    toolset: plan.toolset,
    environment: plan.environment,
    requestedModel: plan.requestedModel,
    model: plan.model,
    thinkingLevel: plan.thinkingLevel,
    planned: plan.tasks.length,
    pending,
    judgeModel: plan.judgeModel,
    scores: pending ? null : benchmark.summarize(results),
    usage: summarizeUsage(results),
  };
  await writeJson(join(root, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (pending || results.some((r) => r.status === "failed"))
    process.exitCode = 1;
}
