import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDACompDA, datasets } from "../dist/index.js";
import manifest from "../dist/adapters/dacomp-da/manifest.json" with { type: "json" };

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "dacomp-da-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("按原题顺序加载，每道题仅提供自己的 SQLite 数据库", async (t) => {
  const root = await fixture(t);
  const rows = [
    { instance_id: "dacomp-006", instruction: "Explain\nprofit volatility." },
    { instance_id: "dacomp-001", instruction: "Allocate credit." },
  ];
  await writeFile(
    join(root, "dacomp-da.jsonl"),
    rows.map((row) => JSON.stringify(row)).join("\r\n") + "\r\n",
  );
  const benchmark = createDACompDA(root);
  await assert.rejects(benchmark.loadTasks(), /dacomp-006.sqlite/);
  for (const { instance_id: id } of rows) {
    await mkdir(join(root, id));
    await writeFile(join(root, id, id + ".sqlite"), "database");
    await writeFile(join(root, id, "rubric.txt"), "hidden");
  }
  const tasks = await benchmark.loadTasks();
  assert.equal(tasks.length, rows.length);
  for (const [i, { id, input, reference }] of tasks.entries()) {
    assert.equal(id, rows[i].instance_id);
    assert.equal(reference.instruction, rows[i].instruction);
    assert.ok(input.prompt.startsWith(rows[i].instruction));
    const workspacePath = `data/${id}.sqlite`;
    assert.ok(input.prompt.includes(workspacePath));
    assert.match(input.prompt, /Do not perform any data cleaning/);
    assert.match(input.prompt, /final_result\.md/);
    assert.match(input.prompt, /Use English for all chart text/);
    assert.match(
      input.prompt,
      /For each chart, explain in one or two sentences/,
    );
    assert.ok(!input.prompt.includes(root));
    assert.deepEqual(input.files, [
      { sourcePath: join(root, id, id + ".sqlite"), workspacePath },
    ]);
  }
});

test("拒绝非法题号、重复题号与空题面", async (t) => {
  const root = await fixture(t);
  const id = "dacomp-001";
  await mkdir(join(root, id));
  await writeFile(join(root, id, id + ".sqlite"), "database");
  const row = { instance_id: id, instruction: "Question" };
  for (const [rows, error] of [
    [[{ ...row, instance_id: "../other" }], /instance/],
    [[row, row], /duplicate/],
    [[{ ...row, instruction: " " }], /instruction/],
  ]) {
    await writeFile(
      join(root, "dacomp-da.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n"),
    );
    await assert.rejects(createDACompDA(root).loadTasks(), error);
  }
});

test("固定清单中的 101 个文件可独立续传、校验和修复", async (t) => {
  const cache = await fixture(t);
  const dataset = datasets.get("dacomp-da");
  const root = join(cache, "dacomp-da", dataset.revision);
  const path = "dacomp-006/dacomp-006.sqlite";
  const file = join(root, path);
  assert.deepEqual(await dataset.inspect(cache), {
    state: "missing",
    cached: 0,
    total: 101,
  });
  // 在测试进程内用小文件替换下载内容，保留真实的路径及下载池调度。
  const contents = new Map();
  for (const [name, entry] of Object.entries(manifest.files)) {
    const data = Buffer.from(name);
    contents.set(name, data);
    const original = { ...entry };
    t.after(() => Object.assign(entry, original));
    entry.bytes = data.length;
    entry.sha256 = createHash("sha256").update(data).digest("hex");
  }
  await mkdir(join(root, "dacomp-006"), { recursive: true });
  await writeFile(file + ".part", contents.get(path).subarray(0, 5));
  const requests = [];
  const source = `https://huggingface.co/datasets/DAComp/dacomp-da/resolve/${dataset.revision}/`;
  t.mock.method(globalThis, "fetch", async (url, { headers }) => {
    assert.ok(url.startsWith(source));
    const name = url.slice(source.length).split("?")[0];
    const data = contents.get(name);
    requests.push(name);
    if (!headers.has("Range")) return new Response(data);
    assert.equal(name, path);
    assert.equal(headers.get("Range"), "bytes=5-");
    return new Response(data.subarray(5), {
      status: 206,
      headers: { "Content-Range": `bytes 5-${data.length - 1}/${data.length}` },
    });
  });
  const progress = [];
  assert.equal(
    await dataset.prepare(cache, { onProgress: (p) => progress.push(p) }),
    root,
  );
  assert.deepEqual(progress.at(-1), {
    cached: 0,
    pending: 101,
    completed: 101,
  });
  assert.equal(requests.length, 101);
  assert.equal(
    await stat(file + ".part", { throwIfNoEntry: false }),
    undefined,
  );
  assert.deepEqual(await dataset.inspect(cache), {
    state: "ready",
    cached: 101,
    total: 101,
  });
  requests.length = 0;
  await dataset.prepare(cache);
  assert.deepEqual(requests, []);
  await writeFile(file, Buffer.alloc(contents.get(path).length));
  assert.deepEqual(await dataset.inspect(cache), {
    state: "incomplete",
    cached: 100,
    total: 101,
  });
  await dataset.prepare(cache);
  assert.deepEqual(requests, [path]);
  assert.deepEqual(await readFile(file), contents.get(path));
});
