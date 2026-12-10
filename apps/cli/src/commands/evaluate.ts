import { randomUUID } from "node:crypto";
import { lstat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  datasets,
  type Benchmark,
  type BenchmarkTask,
  type TaskResult,
} from "benchmarks";
import { Command, Option } from "commander";
import {
  createDockerEnvironment,
  createLocalEnvironment,
  type TaskEnvironment,
} from "environment";
import {
  runAnalysis,
  toolsets,
  type SessionUsage,
  type Toolset,
} from "pi-baseline";
import { cacheDirOption } from "./prepare.js";

interface EvaluationOptions {
  benchmark: string;
  taskId?: string[];
  agent: string;
  toolset: Toolset;
  environment: "local" | "docker";
  model?: string;
  outputDir?: string;
  cacheDir: string;
}

type EvaluationResult = TaskResult<unknown> & {
  model: string | null;
  usage: SessionUsage | null;
};

function summarizeUsage(results: readonly EvaluationResult[]) {
  const total = {
    tasksWithUsage: 0,
    modelCalls: 0,
    toolCalls: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const { usage } of results) {
    if (!usage) continue;
    total.tasksWithUsage++;
    total.modelCalls += usage.modelCalls;
    total.toolCalls += usage.toolCalls;
    total.tokens.input += usage.tokens.input;
    total.tokens.output += usage.tokens.output;
    total.tokens.cacheRead += usage.tokens.cacheRead;
    total.tokens.cacheWrite += usage.tokens.cacheWrite;
    total.tokens.total += usage.tokens.total;
  }
  return total;
}

async function resolveOutputDirectory(outputDir?: string) {
  if (outputDir === undefined) {
    const root = fileURLToPath(
      new URL("../../../../.cache/runs/", import.meta.url),
    );
    return join(root, `eval-${randomUUID()}`);
  }
  if (!outputDir.trim()) throw new Error("--output-dir 不能为空");
  const directory = resolve(outputDir);
  for (const name of ["session.jsonl", "result.json", "summary.json"]) {
    const entry = await lstat(join(directory, name)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
    if (entry)
      throw new Error(`工作区已有 ${name}，请为本次评测指定另一个目录`);
  }
  return directory;
}

async function evaluateTask(
  benchmark: Benchmark<unknown, unknown, unknown>,
  task: BenchmarkTask<unknown>,
  environment: TaskEnvironment,
  options: EvaluationOptions,
): Promise<EvaluationResult> {
  const startedAt = new Date();
  let usage: SessionUsage | null = null;
  let model: string | null = null;
  let answer: string | null = null;
  let stage: "run" | "grade" = "run";
  let result: TaskResult<unknown>;
  try {
    answer = await runAnalysis(task.input.prompt, {
      environment,
      model: options.model,
      toolset: options.toolset,
      onSessionUsage(stats) {
        usage = stats;
      },
      onModelSelected(selected) {
        model = selected;
      },
    });
    stage = "grade";
    const grade = await benchmark.grade(task, { answer });
    result = { taskId: task.id, status: "graded", grade };
  } catch (error) {
    result = {
      taskId: task.id,
      status: "failed",
      stage,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const finishedAt = new Date();
  const record = {
    ...result,
    model,
    startedAt,
    finishedAt,
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    usage,
    answer,
  };
  await writeFile(
    join(environment.hostWorkspaceDir, "result.json"),
    JSON.stringify(record, null, 2) + "\n",
    { flag: "wx" },
  );
  return record;
}

export const evaluate = new Command("run")
  .description("运行智能体，保存逐题结果并汇总评测得分")
  .requiredOption(
    "--benchmark <name>",
    `评测集（${[...datasets.keys()].join(", ")}）`,
  )
  .option(
    "--taskId, --task-id <ids...>",
    "任务 ID，可重复传入或一次指定多个，省略时选择全部任务",
  )
  .addOption(
    new Option("--agent <name>", "智能体实现")
      .choices(["pi-baseline"])
      .default("pi-baseline"),
  )
  .addOption(
    new Option("--environment <backend>", "任务执行环境")
      .choices(["local", "docker"])
      .default("docker"),
  )
  .addOption(
    new Option(
      "--toolset <name>",
      "工具集：通用文件与 Bash 工具，或 notebook 单元格工具",
    )
      .choices(toolsets)
      .default("general"),
  )
  .option("--model <provider/model>", "模型名称，省略时使用项目默认模型")
  .option(
    "--outputDir, --output-dir <dir>",
    "输出目录，默认在 .cache/runs 下创建；批量评测时每题使用独立子目录",
  )
  .addOption(cacheDirOption())
  .action(async (args: EvaluationOptions) => {
    const dataset = datasets.get(args.benchmark);
    if (!dataset) throw new Error(`未知 benchmark：${args.benchmark}`);
    if (
      args.model !== undefined &&
      !/^[^/\s]+\/[^/\s]+(?:\/[^/\s]+)*$/.test(args.model)
    )
      throw new Error("--model 应使用 provider/model 格式");
    const cacheDir = resolve(args.cacheDir);
    const benchmark = await dataset.open(cacheDir);
    const tasks = await benchmark.loadTasks();
    const ids = new Set(args.taskId);
    const tasksById = new Map(tasks.map((task) => [task.id, task]));
    const selected =
      ids.size === 0
        ? tasks
        : Array.from(ids, (id) => {
            const task = tasksById.get(id);
            if (!task) throw new Error(`${benchmark.id} 中没有题号 ${id}`);
            return task;
          });
    const singleTask = ids.size === 1;

    const outputDir = await resolveOutputDirectory(args.outputDir);
    const results: EvaluationResult[] = [];
    const models = new Set<string>();
    const createEnvironment =
      args.environment === "docker"
        ? createDockerEnvironment
        : createLocalEnvironment;
    for (const [index, task] of selected.entries()) {
      const environment = await createEnvironment({
        directory: singleTask
          ? outputDir
          : join(outputDir, `task-${index + 1}`),
        exclusive: !singleTask || args.outputDir === undefined,
        files: task.input.files,
        notebook: args.toolset === "notebook",
        cleanupInputsOnDispose: true,
      });
      try {
        const result = await evaluateTask(benchmark, task, environment, args);
        results.push(result);
        if (result.model) models.add(result.model);
        console.error(
          `[${index + 1}/${selected.length}] ${benchmark.id} #${task.id}  ${result.status}  ${environment.hostWorkspaceDir}`,
        );
        if (result.status === "failed") process.exitCode = 1;
      } finally {
        await environment.dispose();
      }
    }
    const summary = {
      benchmark: benchmark.id,
      agent: args.agent,
      toolset: args.toolset,
      environment: args.environment,
      requestedModel: args.model ?? null,
      model: models.size === 1 ? [...models][0] : null,
      scores: benchmark.summarize(results),
      usage: summarizeUsage(results),
    };
    const json = JSON.stringify(summary, null, 2);
    await writeFile(join(outputDir, "summary.json"), json + "\n", {
      flag: "wx",
    });
    console.log(json);
  });
