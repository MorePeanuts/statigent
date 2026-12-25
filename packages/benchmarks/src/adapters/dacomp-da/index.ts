import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BenchmarkTask } from "../../types.js";
import { grade, summarize, type Reference } from "./score.js";

export function createDACompDA(datasetDir: string) {
  const root = resolve(datasetDir);
  return {
    id: "dacomp-da",
    grade,
    summarize,
    async loadTasks() {
      const text = await readFile(join(root, "dacomp-da.jsonl"), "utf8");
      const tasks: BenchmarkTask<Reference>[] = [];
      const seen = new Set<string>();
      for (const line of text.trimEnd().split(/\r?\n/)) {
        const row = JSON.parse(line);
        const id = row?.instance_id;
        const instruction = row?.instruction;
        if (
          typeof id !== "string" ||
          !/^dacomp-\d{3}$/.test(id) ||
          seen.has(id)
        )
          throw new Error(`Invalid or duplicate DAComp-DA instance: ${id}`);
        if (typeof instruction !== "string" || !instruction.trim())
          throw new Error(`Missing DAComp-DA instruction for ${id}`);
        seen.add(id);
        const sourcePath = join(root, id, `${id}.sqlite`);
        const workspacePath = `data/${id}.sqlite`;
        if (!(await stat(sourcePath, { throwIfNoEntry: false }))?.isFile())
          throw new Error(`Missing DAComp-DA database: ${sourcePath}`);
        tasks.push({
          id,
          input: {
            prompt: [
              instruction.trim(),
              `Use the SQLite database at ${workspacePath}. The data is ready for analysis. Do not perform any data cleaning.`,
              "Write your analysis in English as final_result.md in the current working directory. Save supporting charts as PNG files in the report directory or its subdirectories and embed them using relative Markdown image links.",
              "Use English for all chart text, including titles, axis labels, legends, and captions. Translate any non-English labels before plotting. For each chart, explain in one or two sentences what it shows and how it supports your business conclusions.",
            ].join("\n\n"),
            files: [{ sourcePath, workspacePath }],
          },
          reference: {
            instruction,
            evaluationDir: join(root, "evaluation", id),
          },
        });
      }
      return tasks;
    },
  };
}
