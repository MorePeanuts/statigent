import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { datasets } from "benchmarks";
import { Command, InvalidArgumentError, Option } from "commander";
import {
  getDefaultAnalysisModel,
  resolveThinkingLevel,
  toolsets,
} from "agent-runtime";
import { agents, getAgent } from "../agents.js";
import {
  executeRun,
  withRunLock,
  writeJson,
  type RunPlan,
} from "../evaluation.js";
import { createJudgeFactory } from "../judge.js";
import { cacheDirOption } from "./prepare.js";

type EvaluationOptions = Pick<
  RunPlan,
  "benchmark" | "agent" | "environment" | "cacheDir"
> & {
  toolset?: RunPlan["toolset"];
  thinkingLevel?: string;
  concurrency: number;
  model?: string;
  judgeModel?: string;
  outputDir?: string;
  taskId?: string[];
};

function resolveModelOption(value: string | undefined, option: string): string {
  const name = value ?? getDefaultAnalysisModel();
  if (!name || !/^[^/\s]+\/[^/\s]+(?:\/[^/\s]+)*$/.test(name))
    throw new Error(
      `请在项目配置中指定默认模型，或传入 ${option} provider/model`,
    );
  return name;
}

function gitRevision() {
  const cwd = new URL("../../../../", import.meta.url);
  try {
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return {
      gitCommit: git("rev-parse", "HEAD"),
      gitDirty: !!git("status", "--porcelain"),
    };
  } catch {
    return { gitCommit: null, gitDirty: null };
  }
}

export const taskIds = () =>
  new Option(
    "--taskId, --task-id <ids...>",
    "任务 ID，可重复传入或一次指定多个，省略时选择全部任务",
  );

export const concurrencyOption = () =>
  new Option("-j, --concurrency <n>", "同时执行的最大题数")
    .argParser((value) => {
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1)
        throw new InvalidArgumentError("并发数必须为正整数");
      return n;
    })
    .default(1);

export const evaluate = new Command("run")
  .description("运行智能体，保存逐题结果并汇总评测得分")
  .requiredOption(
    "--benchmark <name>",
    `评测集（${[...datasets.keys()].join(", ")}）`,
  )
  .addOption(taskIds())
  .addOption(concurrencyOption())
  .addOption(
    new Option("--agent <name>", "智能体实现")
      .choices([...agents.keys()])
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
      "工具集：默认 general，autogen、data-interpreter 和 datawiseagent 仅支持 notebook",
    ).choices(toolsets),
  )
  .option(
    "--thinking-level <level>",
    "设置模型的推理强度（off/minimal/low/medium/high/xhigh/max），各模型支持的档位不同",
  )
  .option("--model <provider/model>", "作答模型，省略时使用默认模型")
  .option(
    "--judge-model <provider/model>",
    "需要模型裁判时使用，省略时使用默认模型",
  )
  .option(
    "--outputDir, --output-dir <dir>",
    "输出目录，默认在 .cache/runs 下创建；批量评测时每题使用独立子目录",
  )
  .addOption(cacheDirOption())
  .action(async (args: EvaluationOptions) => {
    const dataset = datasets.get(args.benchmark);
    if (!dataset) throw new Error(`未知 benchmark：${args.benchmark}`);
    const agent = getAgent(args.agent);
    const toolset = args.toolset ?? agent.requiredToolset ?? "general";
    if (agent.requiredToolset && toolset !== agent.requiredToolset)
      throw new Error(
        `${args.agent} 仅支持 --toolset ${agent.requiredToolset}`,
      );
    const model = resolveModelOption(args.model, "--model");
    const thinkingLevel = await resolveThinkingLevel(model, args.thinkingLevel);
    const cacheDir = resolve(args.cacheDir);
    const judgeModel = dataset.requiresJudge
      ? resolveModelOption(args.judgeModel, "--judge-model")
      : undefined;
    const createJudge = judgeModel
      ? await createJudgeFactory(judgeModel, dataset.requiresJudge === "vision")
      : undefined;
    const benchmark = await dataset.open(cacheDir);
    const tasks = await benchmark.loadTasks();
    const ids = [
      ...new Set<string>(args.taskId ?? tasks.map((task) => task.id)),
    ];
    const known = new Set(tasks.map((task) => task.id));
    for (const id of ids)
      if (!known.has(id)) throw new Error(`${benchmark.id} 中没有题号 ${id}`);
    if (args.outputDir !== undefined && !args.outputDir.trim())
      throw new Error("--output-dir 不能为空");
    const root = fileURLToPath(
      new URL("../../../../.cache/runs/", import.meta.url),
    );
    const revision = gitRevision();
    const dir = resolve(args.outputDir ?? join(root, `eval-${randomUUID()}`));
    await mkdir(dir, { recursive: true });
    await withRunLock(dir, async () => {
      const reserved = new Set([
        "run.json",
        "result.json",
        "session.jsonl",
        "judge.jsonl",
        "sessions",
        "workspace",
        "summary.json",
        "retries",
        ...ids.map((_, index) => `task-${index + 1}`),
      ]);
      if ((await readdir(dir)).some((name) => reserved.has(name)))
        throw new Error("输出目录已有评测文件；请使用新目录或 eval resume");
      const plan: RunPlan = {
        ...revision,
        trajectoryVersion: agent.trajectoryVersion,
        benchmark: benchmark.id,
        revision: dataset.revision,
        judgeModel,
        cacheDir,
        agent: args.agent,
        environment: args.environment,
        toolset,
        requestedModel: args.model ?? null,
        model,
        thinkingLevel,
        singleTask: !!args.taskId && ids.length === 1,
        tasks: ids.map((id) => ({ id, attempt: 0 })),
      };
      await writeJson(join(dir, "run.json"), plan);
      console.error(`评测目录：${dir}`);
      await executeRun(
        dir,
        plan,
        benchmark,
        tasks,
        new Set(ids),
        args.concurrency,
        createJudge,
      );
    });
  });
