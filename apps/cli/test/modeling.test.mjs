import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDSBenchModeling } from "benchmarks";
import { executeRun, readJson, writeJson } from "../dist/evaluation.js";

test("补评从原尝试的 local 或 Docker 工作区读取提交，复用已保存的回答", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "modeling-resume-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const benchmark = createDSBenchModeling(root);
  const id = "titanic";
  const csv = "PassengerId,Survived\n1,0\n2,1\n";
  const answerPath = join(root, "test_answer.csv");
  await writeFile(answerPath, csv);
  for (const environment of ["local", "docker"]) {
    const dir = join(root, environment);
    const attempt = environment === "docker" ? 2 : 1;
    const taskDir =
      attempt === 1 ? dir : join(dir, "retries", "task-1", "attempt-2");
    const workspace =
      environment === "docker" ? join(taskDir, "workspace") : taskDir;
    await mkdir(workspace, { recursive: true });
    const plan = {
      benchmark: benchmark.id,
      environment,
      singleTask: true,
      tasks: [{ id, attempt }],
    };
    const path = join(taskDir, "result.json");
    await writeJson(path, {
      taskId: id,
      answer: "saved",
      durationMs: 1,
      usage: null,
      ...(attempt === 1
        ? { status: "answered" }
        : { status: "failed", stage: "grade", error: "interrupted" }),
    });
    await writeFile(join(workspace, "submission.csv"), csv);
    await executeRun(
      dir,
      plan,
      benchmark,
      [{ id, reference: { answerPath } }],
      new Set([id]),
      1,
    );
    assert.equal(plan.tasks[0].attempt, attempt);
    const record = await readJson(path);
    assert.equal(record.status, "graded");
    assert.equal(record.answer, "saved");
    assert.equal(record.grade.rpg, 1);
  }
});
