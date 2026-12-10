import type { TaskResult } from "../../types.js";

export interface DABenchGrade {
  outcome: "correct" | "partial" | "incorrect";
  items: {
    name: string;
    expected: string;
    actual: string | null;
    correct: boolean;
  }[];
}

export interface DABenchSummary {
  planned: number;
  graded: number;
  runFailures: number;
  gradeFailures: number;
  abq: number;
  pasq: number;
  uasq: number;
  successRate: number;
}

function matches(actual: string | undefined, expected: string): boolean {
  if (actual === expected) return true;
  // Only compare decimal numbers. Empty strings and hexadecimal text are not numeric answers.
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  if (
    actual === undefined ||
    !decimal.test(actual.trim()) ||
    !decimal.test(expected.trim())
  )
    return false;
  return Math.abs(Number(actual) - Number(expected)) < 1e-6;
}

export function gradeAnswer(
  reference: ReadonlyMap<string, string>,
  answer: string,
): DABenchGrade {
  const predictions = new Map<string, string>();
  for (const match of answer.matchAll(/@([\p{L}\p{N}_]+)\[(.*?)\]/gu)) {
    predictions.set(match[1], match[2]);
  }
  const items = Array.from(reference, ([name, expected]) => {
    const actual = predictions.get(name);
    return {
      name,
      expected,
      actual: actual ?? null,
      correct: matches(actual, expected),
    };
  });
  if (items.every((item) => item.correct)) return { outcome: "correct", items };
  return {
    outcome: items.some((item) => item.correct) ? "partial" : "incorrect",
    items,
  };
}

export function summarize(
  results: readonly TaskResult<DABenchGrade>[],
): DABenchSummary {
  let runFailures = 0;
  let gradeFailures = 0;
  let complete = 0;
  let correctItems = 0;
  let totalItems = 0;
  let proportional = 0;
  for (const result of results) {
    if (result.status === "failed") {
      if (result.stage === "run") runFailures++;
      else gradeFailures++;
      continue;
    }
    const { items } = result.grade;
    const correct = items.filter((item) => item.correct).length;
    if (correct === items.length) complete++;
    correctItems += correct;
    totalItems += items.length;
    proportional += correct / items.length;
  }
  const planned = results.length;
  const graded = planned - runFailures - gradeFailures;
  return {
    planned,
    graded,
    runFailures,
    gradeFailures,
    abq: graded ? complete / graded : 0,
    pasq: graded ? proportional / graded : 0,
    uasq: totalItems ? correctItems / totalItems : 0,
    successRate: planned ? complete / planned : 0,
  };
}
