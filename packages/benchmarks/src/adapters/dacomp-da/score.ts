import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { JudgeClient } from "../../judges/types.js";
import type {
  BenchmarkTask,
  GradingContext,
  Submission,
  TaskResult,
} from "../../types.js";
import { judgeRubrics } from "./judges/rubrics.js";
import { judgeText } from "./judges/text.js";
import { judgeVisualization } from "./judges/visualization.js";
import { readReport, reportImages } from "./reports.js";

export interface Reference {
  instruction: string;
  evaluationDir: string;
}

const metadataSchema = Type.Object({
  Total: Type.Number({ exclusiveMinimum: 0 }),
  Completeness: Type.Number({ exclusiveMinimum: 0 }),
  Accuracy: Type.Number({ exclusiveMinimum: 0 }),
  Conclusiveness: Type.Number({ minimum: 0 }),
});

// 补评时即使报告、某一张图或提示词发生改变，也只重算输入有变化的调用。
function step(
  client: JudgeClient,
  checkpoint: GradingContext["checkpoint"],
  key: string,
): JudgeClient {
  if (!checkpoint) return client;
  return async (request) => {
    const digest = createHash("sha256")
      .update(JSON.stringify(request))
      .digest("hex");
    const saved = checkpoint.previous[key];
    if (
      saved &&
      typeof saved === "object" &&
      "digest" in saved &&
      saved.digest === digest &&
      "result" in saved &&
      Check(request.resultSchema, saved.result)
    )
      return saved.result;
    const result = await client(request);
    await checkpoint.save(key, { digest, result });
    return result;
  };
}

function gsb(differences: number[]) {
  const net = differences.reduce(
    (sum, d) => sum + (d > 3 ? 1 : d < -3 ? -1 : 0),
    0,
  );
  return differences.length ? (100 * Math.max(0, net)) / differences.length : 0;
}

export async function grade(
  task: BenchmarkTask<Reference>,
  submission: Submission,
  context?: GradingContext,
) {
  if (!context?.judge) throw new Error("DAComp-DA 评分需要提供模型裁判");
  const { judge: client, checkpoint } = context;
  const { workspaceDir } = submission;
  if (!workspaceDir) throw new Error("DAComp-DA 需要提交工作区");
  const { instruction, evaluationDir } = task.reference;
  const metadata = JSON.parse(
    await readFile(join(evaluationDir, "metadata.json"), "utf8"),
  );
  if (!Check(metadataSchema, metadata))
    throw new Error(`无效的 DAComp-DA 分值配置：${task.id}`);
  const report = await readReport(workspaceDir);
  if (!report) {
    return {
      completed: false,
      error: "缺少有效的 final_result.md",
      completeness: 0,
      accuracy: 0,
      insightfulness: metadata.Conclusiveness ? 0 : null,
      rubric: 0,
      readability: 0,
      analyticalDepth: 0,
      visualization: 0,
      score: 0,
    };
  }
  const rubricText = await readFile(join(evaluationDir, "rubric.txt"), "utf8");
  const trajectory = await submission.readTrajectory?.();
  const { items } = await judgeRubrics(
    step(client, checkpoint, "rubric"),
    instruction,
    rubricText,
    trajectory,
    report,
  );
  const points = { completeness: 0, accuracy: 0, insightfulness: 0 };
  for (const item of items) points[item.dimension] += item.score;
  // 以官方 metadata.json 为分母。部分题目的 rubric 标题和实际满分不一致。
  const percent = (value: number, max: number) =>
    Math.min(100, (100 * value) / max);
  const rubric = percent(
    points.completeness + points.accuracy + points.insightfulness,
    metadata.Total,
  );
  const images = await reportImages(workspaceDir, report, "candidate");
  const comparisons = [];
  for (let i = 0; i < 5; i++) {
    const key = `gsb_ref_${i}`;
    const dir = join(evaluationDir, key);
    const reference = (
      await readFile(join(dir, `${task.id}_${key}.md`), "utf8")
    ).trim();
    const text = await judgeText(
      step(client, checkpoint, `text-${i}`),
      report,
      reference,
    );
    const visual = images.length
      ? await judgeVisualization(
          step(client, checkpoint, `visual-${i}`),
          report,
          reference,
          [...images, ...(await reportImages(dir, reference, "reference"))],
        )
      : null;
    const r = text.readability;
    const a = text.analyticalDepth;
    comparisons.push({
      reference: key,
      text,
      visual,
      readability: r.clarity + r.structure + r.emphasis + r.concision,
      analyticalDepth: a.perspectives + a.reasoning + a.relevance + a.impact,
      visualization: visual
        ? visual.clarity + visual.appropriateness + visual.integration
        : null,
    });
  }
  const readability = gsb(comparisons.map((c) => c.readability));
  const analyticalDepth = gsb(comparisons.map((c) => c.analyticalDepth));
  const visualization = gsb(comparisons.flatMap((c) => c.visualization ?? []));
  return {
    completed: true,
    items,
    comparisons,
    completeness: percent(points.completeness, metadata.Completeness),
    accuracy: percent(points.accuracy, metadata.Accuracy),
    insightfulness: metadata.Conclusiveness
      ? percent(points.insightfulness, metadata.Conclusiveness)
      : null,
    rubric,
    readability,
    analyticalDepth,
    visualization,
    score:
      (6 * rubric + readability + analyticalDepth + 2 * visualization) / 10,
  };
}

type Grade = Awaited<ReturnType<typeof grade>>;

export function summarize(results: readonly TaskResult<Grade>[]) {
  const grades = results.flatMap((r) =>
    r.status === "graded" ? [r.grade] : [],
  );
  const runFailures = results.filter(
    (r) => r.status === "failed" && r.stage === "run",
  ).length;
  const gradeFailures = results.length - grades.length - runFailures;
  function mean(
    key:
      | "rubric"
      | "completeness"
      | "accuracy"
      | "insightfulness"
      | "readability"
      | "analyticalDepth"
      | "visualization"
      | "score",
  ) {
    const values = grades.flatMap((g) => g[key] ?? []);
    return values.length
      ? values.reduce((sum, x) => sum + x, 0) / values.length
      : null;
  }
  return {
    total: results.length,
    graded: grades.length,
    invalidSubmissions: grades.filter((g) => !g.completed).length,
    runFailures,
    gradeFailures,
    provisional: runFailures + gradeFailures > 0,
    completeness: mean("completeness"),
    accuracy: mean("accuracy"),
    insightfulness: mean("insightfulness"),
    readability: mean("readability"),
    analyticalDepth: mean("analyticalDepth"),
    visualization: mean("visualization"),
    rubric: mean("rubric"),
    score: mean("score"),
  };
}
