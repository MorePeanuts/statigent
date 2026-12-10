import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BenchmarkTask, ModelJudge, Submission } from "../../types.js";
import { instructions, summarize, verdictSchema } from "./score.js";
import attachments from "./attachments.json" with { type: "json" };

type Answer = string | number | Record<string, string | number>;
interface Reference {
  caseId: string;
  question: string;
  answer: Answer;
}
interface Case {
  id: string;
  questions: string[];
  answers: Answer[];
}

// 仅原题工作簿和配图。发布包还含解题笔记、导出表和第三方解答。
const caseFiles: Readonly<Record<string, readonly string[]>> = attachments;

export function parseCases(text: string): Case[] {
  // 此发布版本的 data.json 是每行一个案例的 JSONL。
  const cases: Case[] = text
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const ids = new Set<string>();
  for (const sample of cases) {
    if (
      typeof sample.id !== "string" ||
      !/^\d{8}$/.test(sample.id) ||
      ids.has(sample.id)
    )
      throw new Error(`Invalid or duplicate DSBench case id: ${sample.id}`);
    ids.add(sample.id);
    if (
      !Array.isArray(sample.questions) ||
      !sample.questions.every(
        (q) => typeof q === "string" && /^question\d+$/.test(q),
      ) ||
      new Set(sample.questions).size !== sample.questions.length ||
      !Array.isArray(sample.answers) ||
      sample.questions.length !== sample.answers.length
    )
      throw new Error(`Invalid DSBench questions or answers in ${sample.id}`);
  }
  return cases;
}

export function casePaths(sample: Case): string[] {
  return [
    "introduction.txt",
    ...sample.questions.map((q) => q + ".txt"),
    ...(caseFiles[sample.id] ?? []),
  ].map((name) => `data/${sample.id}/${name}`);
}

export function createDSBenchAnalysis(datasetDir: string, judge?: ModelJudge) {
  const root = resolve(datasetDir);
  return {
    id: "dsbench-analysis",
    async grade(task: BenchmarkTask<Reference>, submission: Submission) {
      if (!judge) throw new Error("DSBench 评分需要提供模型裁判");
      const { question, answer } = task.reference;
      return judge({
        instructions,
        input: {
          question,
          referenceAnswer: answer,
          candidateAnswer: submission.answer,
        },
        resultSchema: verdictSchema,
      });
    },
    summarize,
    async loadTasks() {
      const cases = parseCases(await readFile(join(root, "data.json"), "utf8"));
      const tasks: BenchmarkTask<Reference>[] = [];
      for (const sample of cases) {
        const dir = join(root, "data", sample.id);
        const background = await readFile(
          join(dir, "introduction.txt"),
          "utf8",
        );
        const files = (caseFiles[sample.id] ?? []).map((name) => ({
          sourcePath: join(dir, name),
          workspacePath: `data/${name}`,
        }));
        const fileList = files.map((f) => f.workspacePath).join("\n");
        for (const [i, name] of sample.questions.entries()) {
          const question = await readFile(join(dir, name + ".txt"), "utf8");
          tasks.push({
            id: `${sample.id}/${name}`,
            input: {
              prompt: [
                background.trim(),
                question.trim(),
                fileList && `Input files:\n${fileList}`,
              ]
                .filter(Boolean)
                .join("\n\n"),
              files,
            },
            reference: {
              caseId: sample.id,
              question,
              answer: sample.answers[i],
            },
          });
        }
      }
      return tasks;
    },
  };
}
