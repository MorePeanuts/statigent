import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { CsvError, parse } from "csv-parse";
import type { BenchmarkTask, Submission, TaskResult } from "../../types.js";
import { InvalidSubmission, metrics } from "./metrics.js";
import scores from "./scores.json" with { type: "json" };

export interface Reference {
  answerPath: string;
}

const rules: Readonly<
  Record<string, { metric: string; baseline: number; gt: number }>
> = scores;

interface Grade {
  metric: string;
  score: number | null;
  rpg: number;
  completed: boolean;
  error?: string;
}

async function* rows(path: string): AsyncGenerator<string[], void> {
  const input = createReadStream(path);
  const csv = parse({ bom: true, skip_empty_lines: true });
  input.on("error", (error) => csv.destroy(error));
  input.pipe(csv);
  try {
    for await (const row of csv) yield row;
  } finally {
    input.destroy();
    csv.destroy();
  }
}

async function* submissionRows(path: string) {
  try {
    yield* rows(path);
  } catch (error) {
    if (error instanceof CsvError)
      throw new InvalidSubmission(`CSV 格式错误：${error.code}`);
    throw error;
  }
}

async function evaluateCsv(
  answerPath: string,
  predictionPath: string,
  metric: keyof typeof metrics,
) {
  const actual = rows(answerPath);
  const predicted = submissionRows(predictionPath);
  try {
    const header = (await actual.next()).value;
    if (!header || header.length < 2 || new Set(header).size !== header.length)
      throw new Error("DSBench 标准答案表头无效");
    const submitted = (await predicted.next()).value;
    if (
      !submitted ||
      submitted.length !== header.length ||
      header.some((column, i) => column !== submitted[i])
    )
      throw new InvalidSubmission("提交表头与要求的列名或顺序不符");

    // 固定版本的 74 份 test_answer.csv 均以首列标识测试样本。
    const columns = header
      .slice(1)
      .map(() => metrics[metric](header.length - 1));
    const multiclass = metric === "logLoss" && columns.length > 1;
    let count = 0;
    for await (const answer of actual) {
      const row = (await predicted.next()).value;
      if (!row) throw new InvalidSubmission("提交行数少于测试集");
      count++;
      if (!row[0] || row[0] !== answer[0])
        throw new InvalidSubmission(
          `第 ${count} 条预测的标识符或顺序与测试集不符`,
        );
      let probabilitySum = 0;
      for (const [i, column] of columns.entries()) {
        const value = row[i + 1];
        if (!value.trim())
          throw new InvalidSubmission(
            `第 ${count} 条预测缺少 ${header[i + 1]}`,
          );
        column.add(answer[i + 1], value);
        if (multiclass) probabilitySum += Number(value);
      }
      if (multiclass && !(Math.abs(probabilitySum - 1) <= 1e-6))
        throw new InvalidSubmission(`第 ${count} 条预测的类别概率之和应为 1`);
    }
    if (!count) throw new Error("DSBench 标准答案为空");
    if (!(await predicted.next()).done)
      throw new InvalidSubmission("提交行数多于测试集");
    const sum = columns.reduce((sum, column) => sum + column.score(), 0);
    return multiclass ? sum : sum / columns.length;
  } finally {
    await Promise.all([actual.return(), predicted.return()]);
  }
}

export async function grade(
  task: BenchmarkTask<Reference>,
  submission: Submission,
): Promise<Grade> {
  const rule = rules[task.id];
  if (
    !rule ||
    !Object.hasOwn(metrics, rule.metric) ||
    rule.gt === rule.baseline
  )
    throw new Error(`DSBench Modeling 评分配置无效：${task.id}`);
  const { metric, gt, baseline } = rule;
  if (!submission.workspaceDir)
    throw new Error("DSBench Modeling 需要提交工作区");
  const path = join(submission.workspaceDir, "submission.csv");
  try {
    const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!info?.isFile())
      throw new InvalidSubmission("工作区缺少普通文件 submission.csv");
    const score = await evaluateCsv(
      task.reference.answerPath,
      path,
      metric as keyof typeof metrics,
    );
    // 上游将成功计算但相关系数未定义的提交计为完成，RPG 记零。
    if (Number.isNaN(score) && (metric === "pearson" || metric === "spearman"))
      return { metric, completed: true, score: null, rpg: 0 };
    if (!Number.isFinite(score))
      throw new InvalidSubmission("预测结果超出指标的有效范围");
    return {
      metric,
      completed: true,
      score,
      rpg: Math.max(0, (score - baseline) / (gt - baseline)),
    };
  } catch (error) {
    if (!(error instanceof InvalidSubmission)) throw error;
    return {
      metric,
      completed: false,
      score: null,
      rpg: 0,
      error: error.message,
    };
  }
}

export function summarize(results: readonly TaskResult<Grade>[]) {
  let completed = 0,
    invalidSubmissions = 0,
    runFailures = 0,
    gradeFailures = 0,
    sum = 0;
  for (const result of results) {
    if (result.status === "failed") {
      if (result.stage === "run") runFailures++;
      else gradeFailures++;
    } else if (result.grade.completed) {
      completed++;
      sum += result.grade.rpg;
    } else invalidSubmissions++;
  }
  const total = results.length;
  return {
    total,
    completed,
    invalidSubmissions,
    runFailures,
    gradeFailures,
    provisional: runFailures + gradeFailures > 0,
    taskSuccessRate: total ? completed / total : 0,
    rpg: total ? sum / total : 0,
  };
}
