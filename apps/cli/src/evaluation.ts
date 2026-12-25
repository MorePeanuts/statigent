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
  sumUsage,
  type SessionUsage,
  type ThinkingLevel,
  type Toolset,
} from "agent-runtime";
import { getAgent } from "./agents.js";

export interface RunPlan {
  trajectoryVersion: number;
  gitCommit: string | null;
  gitDirty: boolean | null;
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
  roleUsage?: Record<string, SessionUsage>;
  investigations?: number;
  runDurationMs: number;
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
    runDurationMs: 0,
    answer: null,
  };
  let environment;
  let outcome: TaskResult<unknown> | { status: "answered"; taskId: string };
  try {
    const options = {
      files: task.input.files,
      notebook: plan.toolset === "notebook",
      cleanupInputsOnDispose: true,
    };
    // Docker 后端会在尝试目录下创建并挂载 workspace/。
    environment =
      plan.environment === "docker"
        ? await createDockerEnvironment({ ...options, directory: dir })
        : await createLocalEnvironment({
            ...options,
            directory: join(dir, "workspace"),
            exclusive: true,
          });
    session.answer = await getAgent(plan.agent).runAnalysis(task.input.prompt, {
      runDirectory: dir,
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
      onRoleUsage(roles, investigations) {
        session.roleUsage = roles;
        session.investigations = investigations;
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
      runDurationMs: now - start,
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
  plan: RunPlan,
  benchmark: Adapter,
  task: BenchmarkTask<unknown>,
  session: SessionRecord,
  judge?: JudgeClient,
): Promise<Terminal> {
  const start = Date.now();
  let outcome: TaskResult<unknown>;
  const checkpoints = { ...session.checkpoints };
  // 只继承作答阶段的字段，补评不能把上次的错误状态写回新结果。
  const answerRecord = {
    taskId: task.id,
    model: session.model,
    usage: session.usage,
    roleUsage: session.roleUsage,
    investigations: session.investigations,
    answer: session.answer,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    durationMs: session.durationMs,
    runDurationMs: session.runDurationMs,
  };
  try {
    const grade = await benchmark.grade(
      task,
      {
        answer: session.answer!,
        workspaceDir: join(dir, "workspace"),
        readTrajectory: () => getAgent(plan.agent).readTrajectory(dir),
      },
      {
        judge,
        checkpoint: {
          previous: checkpoints,
          async save(key, value) {
            checkpoints[key] = value;
            // 评分中断时保留已完成的步骤，重启作答则使用新的尝试目录。
            await writeJson(join(dir, "result.json"), {
              ...answerRecord,
              status: "answered",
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
    ...answerRecord,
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
  const graded = results.filter((r) => r.status === "graded");
  const usages = graded.flatMap((r) => r.usage ?? []);
  const roleUsage: Record<string, SessionUsage> = {};
  let investigations = 0;
  for (const result of graded) {
    for (const [role, usage] of Object.entries(result.roleUsage ?? {}))
      roleUsage[role] = roleUsage[role]
        ? sumUsage(roleUsage[role], usage)
        : usage;
    investigations += result.investigations ?? 0;
  }
  return {
    usage: { tasksWithUsage: usages.length, ...sumUsage(...usages) },
    ...(Object.keys(roleUsage).length ? { roleUsage, investigations } : {}),
    runDurationMs: graded.reduce(
      (sum, result) => sum + result.runDurationMs,
      0,
    ),
  };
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
    return gradeAnswer(dir, plan, benchmark, task, record, judge);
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
  const agent = getAgent(plan.agent);
  if (plan.trajectoryVersion !== agent.trajectoryVersion)
    throw new Error("智能体或轨迹版本与原评测计划不符");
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
    gitCommit: plan.gitCommit,
    gitDirty: plan.gitDirty,
    trajectoryVersion: plan.trajectoryVersion,
    ...summarizeUsage(results),
  };
  await writeJson(join(root, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (pending || results.some((r) => r.status === "failed"))
    process.exitCode = 1;
}
