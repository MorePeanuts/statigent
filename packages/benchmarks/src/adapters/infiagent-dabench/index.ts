import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { Benchmark, BenchmarkTask } from "../../types.js";
import {
  gradeAnswer,
  summarize,
  type DABenchGrade,
  type DABenchSummary,
} from "./score.js";

type Reference = ReadonlyMap<string, string>;

async function readRows<T>(
  path: string,
  parse: (row: Record<string, unknown>) => T,
): Promise<T[]> {
  const lines = (await readFile(path, "utf8")).split(/\r?\n/);
  return lines.flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      const row = JSON.parse(line);
      if (!row || typeof row !== "object" || Array.isArray(row))
        throw new Error("Expected an object");
      return [parse(row)];
    } catch (cause) {
      throw new Error(`Invalid record in ${path} at line ${index + 1}`, {
        cause,
      });
    }
  });
}

function taskId(value: unknown): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    throw new Error("Invalid question id");
  return String(value);
}

export function createInfiAgentDABench(
  datasetDir: string,
): Benchmark<Reference, DABenchGrade, DABenchSummary> {
  const root = resolve(datasetDir);
  return {
    id: "infiagent-dabench",
    async loadTasks() {
      const references = new Map<string, Reference>();
      await readRows(
        join(root, "da-dev-labels.jsonl"),
        ({ id, common_answers }) => {
          const key = taskId(id);
          if (references.has(key)) throw new Error(`Duplicate label id ${key}`);
          if (!Array.isArray(common_answers) || !common_answers.length)
            throw new Error("Missing answers");
          const answers = new Map<string, string>();
          for (const pair of common_answers) {
            if (
              !Array.isArray(pair) ||
              pair.length !== 2 ||
              typeof pair[0] !== "string" ||
              (typeof pair[1] !== "string" && typeof pair[1] !== "number")
            ) {
              throw new Error("Invalid answer pair");
            }
            answers.set(pair[0], String(pair[1]));
          }
          references.set(key, answers);
        },
      );

      const tasks = await readRows(
        join(root, "da-dev-questions.jsonl"),
        (row): BenchmarkTask<Reference> => {
          const id = taskId(row.id);
          const reference = references.get(id);
          if (!reference)
            throw new Error(`Missing label or duplicate question id ${id}`);
          references.delete(id);
          const { question, constraints, format, file_name } = row;
          if (
            typeof question !== "string" ||
            typeof constraints !== "string" ||
            typeof format !== "string"
          ) {
            throw new Error("Invalid question, constraints or format");
          }
          if (
            typeof file_name !== "string" ||
            basename(file_name) !== file_name ||
            !file_name.endsWith(".csv")
          ) {
            throw new Error("Invalid table filename");
          }
          const workspacePath = `data/${file_name}`;
          return {
            id,
            input: {
              prompt: [
                `Data file: ${workspacePath}`,
                question,
                constraints,
                `Final answer format:\n${format}`,
              ].join("\n\n"),
              files: [
                {
                  sourcePath: join(root, "da-dev-tables", file_name),
                  workspacePath,
                },
              ],
            },
            reference,
          };
        },
      );
      if (references.size)
        throw new Error("Some DABench labels have no matching question");
      return tasks;
    },
    async grade(task, submission) {
      return gradeAnswer(task.reference, submission.answer);
    },
    summarize,
  };
}
