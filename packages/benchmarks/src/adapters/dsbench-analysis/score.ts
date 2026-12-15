import type { TaskResult } from "../../types.js";

export function summarize(
  results: readonly TaskResult<{ correct: boolean }>[],
) {
  const cases = new Map<string, { total: number; correct: number }>();
  let correct = 0,
    runFailures = 0,
    gradeFailures = 0;
  for (const result of results) {
    const caseId = result.taskId.split("/")[0];
    const group = cases.get(caseId) ?? { total: 0, correct: 0 };
    group.total++;
    if (result.status === "graded" && result.grade.correct) {
      group.correct++;
      correct++;
    }
    cases.set(caseId, group);
    if (result.status === "failed") {
      if (result.stage === "run") runFailures++;
      else gradeFailures++;
    }
  }
  const total = results.length;
  const caseSum = Array.from(cases.values()).reduce(
    (sum, group) => sum + group.correct / group.total,
    0,
  );
  return {
    total,
    correct,
    cases: cases.size,
    runFailures,
    gradeFailures,
    provisional: gradeFailures > 0 || runFailures > 0,
    taskAccuracy: total ? correct / total : 0,
    competitionAccuracy: cases.size ? caseSum / cases.size : 0,
  };
}
