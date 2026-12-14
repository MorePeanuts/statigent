import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDSBenchModeling } from "../dist/index.js";

async function fixture(t, id, answer) {
  const root = await mkdtemp(join(tmpdir(), "dsbench-modeling-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const benchmark = createDSBenchModeling(root);
  const answerPath = join(root, "test_answer.csv");
  await writeFile(answerPath, answer);
  const path = join(root, "submission.csv");
  const task = { id, reference: { answerPath } };
  async function grade(csv) {
    if (csv !== undefined) await writeFile(path, csv);
    return benchmark.grade(task, { answer: "", workspaceDir: root });
  }
  return { benchmark, grade, path, answerPath };
}

test("建模评分校验表头、行数、标识符和预测值，文件缺失与评分故障分别处理", async (t) => {
  const { grade, path, answerPath } = await fixture(
    t,
    "titanic",
    "PassengerId,Survived\n01,1\n02,0\n",
  );
  for (const csv of [
    undefined,
    "",
    "PassengerId,pred\n01,1\n02,0\n",
    "PassengerId,Survived\n01,1\n",
    "PassengerId,Survived\n01,1\n02,0\n03,0\n",
    "PassengerId,Survived\n01,1\n01,0\n",
    "PassengerId,Survived\n02,0\n01,1\n",
    "PassengerId,Survived\n01,NaN\n02,0\n",
    'PassengerId,Survived\n01,"1\n02,0\n',
  ]) {
    const result = await grade(csv);
    assert.equal(result.completed, false);
    assert.equal(result.rpg, 0);
  }
  await rm(path);
  await symlink(answerPath, path);
  assert.equal((await grade()).completed, false);
  await rm(path);
  await rm(answerPath);
  await assert.rejects(grade("PassengerId,Survived\n01,0\n02,1\n"), {
    code: "ENOENT",
  });
});

test("多目标 AUC 分列计算，平分使用平均秩，失败与无效提交都计入分母", async (t) => {
  const { grade, benchmark } = await fixture(
    t,
    "playground-series-s3e18",
    "id,EC1,EC2\na,1,0\nb,0,1\n",
  );
  const result = await grade("\uFEFFid,EC1,EC2\r\na,0.8,0.5\r\nb,0.2,0.5\r\n");
  assert.equal(result.score, 0.75);
  assert.equal(result.rpg, 0.5);
  const invalid = await grade("");
  assert.deepEqual(
    benchmark.summarize([
      { status: "graded", grade: result },
      { status: "graded", grade: invalid },
      { status: "failed", stage: "run" },
      { status: "failed", stage: "grade" },
    ]),
    {
      total: 4,
      completed: 1,
      invalidSubmissions: 1,
      runFailures: 1,
      gradeFailures: 1,
      provisional: true,
      taskSuccessRate: 0.25,
      rpg: 0.125,
    },
  );
});

test("误差指标按下降幅度归一化，低于基线的提交仍算完成", async (t) => {
  const { grade } = await fixture(
    t,
    "bike-sharing-demand",
    "datetime,count\na,0\nb,0\n",
  );
  const result = await grade("datetime,count\na,1\nb,1\n");
  assert.ok(
    Math.abs(result.rpg - (1 - Math.log(2) / 4.8010933083004215)) < 1e-12,
  );
  const poor = await grade("datetime,count\na,999\nb,999\n");
  assert.equal(poor.completed, true);
  assert.equal(poor.rpg, 0);
});

test("文本评分支持带引号、逗号和换行的 CSV 字段", async (t) => {
  const { grade } = await fixture(
    t,
    "tweet-sentiment-extraction",
    'textID,selected_text\nx,"Hello,\nWorld"\n',
  );
  const result = await grade('textID,selected_text\nx,"world hello,"\n');
  assert.equal(result.score, 1);
});
