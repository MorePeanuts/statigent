import { join, resolve } from "node:path";
import { createModelJudge } from "../judge.js";
import { datasets } from "benchmarks";
import { Command } from "commander";
import {
  executeRun,
  readJson,
  withRunLock,
  type RunPlan,
} from "../evaluation.js";
import { concurrencyOption, taskIds } from "./evaluate.js";

export const resume = new Command("resume")
  .description("恢复未完成或失败的题目，并重新汇总整场评测")
  .argument("<run-dir>", "含 run.json 的评测目录")
  .addOption(taskIds())
  .addOption(concurrencyOption())
  .action(async (runDir, args) => {
    const dir = resolve(runDir);
    await withRunLock(dir, async () => {
      const plan = await readJson<RunPlan>(join(dir, "run.json"));
      if (plan?.version !== 1)
        throw new Error("找不到受支持的 run.json，无法确定原评测计划");
      const dataset = datasets.get(plan.benchmark);
      if (!dataset || dataset.revision !== plan.revision)
        throw new Error("评测集或版本与原计划不符");
      const ids = new Set<string>(
        args.taskId ?? plan.tasks.map((task) => task.id),
      );
      const known = new Set(plan.tasks.map((task) => task.id));
      for (const id of ids)
        if (!known.has(id)) throw new Error(`原评测未选择题号 ${id}`);
      if (dataset.requiresJudge && !plan.judgeModel)
        throw new Error("原评测计划缺少裁判模型，无法补评");
      const judge = plan.judgeModel
        ? await createModelJudge(
            plan.judgeModel,
            dataset.requiresJudge === "vision",
          )
        : undefined;
      const benchmark = await dataset.open(plan.cacheDir);
      await executeRun(
        dir,
        plan,
        benchmark,
        await benchmark.loadTasks(),
        ids,
        args.concurrency,
        judge,
      );
    });
  });
