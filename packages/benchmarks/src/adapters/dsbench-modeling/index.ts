import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BenchmarkTask } from "../../types.js";
import manifest from "./manifest.json" with { type: "json" };
import { grade, summarize, type Reference } from "./score.js";

const sampleFiles: Readonly<Record<string, string>> = manifest.sampleFiles;

// 压缩包中还有未收录的竞赛，任务范围和顺序以 data.json 为准。
export function parseCompetitions(text: string) {
  const seen = new Set<string>();
  return text
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => {
      const id: unknown = JSON.parse(line).name;
      if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id) || seen.has(id))
        throw new Error(`Invalid or duplicate DSBench competition: ${id}`);
      seen.add(id);
      const sample = sampleFiles[id] ?? "sample_submission.csv";
      const inputs = ["train.csv", "test.csv", sample].map((name) => ({
        path: `data/data_resplit/${id}/${name}`,
        workspacePath: `data/${name}`,
      }));
      return {
        id,
        description: `data/task/${id}.txt`,
        inputs,
        answer: `data/answers/${id}/test_answer.csv`,
      };
    });
}

export function createDSBenchModeling(datasetDir: string) {
  const root = resolve(datasetDir);
  return {
    id: "dsbench-modeling",
    grade,
    summarize,
    async loadTasks() {
      const competitions = parseCompetitions(
        await readFile(join(root, "data.json"), "utf8"),
      );
      const tasks: BenchmarkTask<Reference>[] = [];
      for (const { id, description, inputs, answer } of competitions) {
        const text = await readFile(join(root, description), "utf8");
        const files = inputs.map(({ path, workspacePath }) => ({
          sourcePath: join(root, path),
          workspacePath,
        }));
        const [train, test, sample] = files;
        tasks.push({
          id,
          input: {
            prompt: [
              text.trim(),
              `Train on ${train.workspacePath} and predict for ${test.workspacePath}. These files use a new split of the original competition data.`,
              `Use only the header of ${sample.workspacePath} for the submission column names and order. Predict every row of ${test.workspacePath}, preserving its identifiers and row order. Ignore the sample's data rows.`,
              "Save your predictions as submission.csv in the current working directory.",
            ].join("\n\n"),
            files,
          },
          reference: { answerPath: join(root, answer) },
        });
      }
      return tasks;
    },
  };
}
