import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { crc32 } from "node:zlib";
import {
  registerDataset,
  type DatasetStatus,
  type PrepareOptions,
} from "../datasets.js";
import {
  extractDSBenchArchive,
  prepareDSBench,
  type EntryIndex,
} from "../dsbench.js";
import { createDSBenchModeling, parseCompetitions } from "./index.js";
import manifest from "./manifest.json" with { type: "json" };

const { revision, sha256 } = manifest;
const source = `https://huggingface.co/datasets/liqiang888/DSBench/resolve/${revision}/data_modeling/`;
type Resource = keyof typeof sha256;

// 固定版本 ZIP 中正式任务的目录摘要，按路径排序。mtime 只用于跳过未变动的文件。
function validIndex(index: EntryIndex) {
  const hash = createHash("sha256");
  for (const path of Object.keys(index).sort()) {
    const { size, crc } = index[path];
    hash.update(`${path}\t${size}\t${crc}\n`);
  }
  return hash.digest("hex") === manifest.entryIndexSha256;
}

async function checkExtracted(root: string) {
  try {
    const index: EntryIndex = JSON.parse(
      await readFile(join(root, "entries.json"), "utf8"),
    );
    if (!validIndex(index)) return false;
    for (const [path, entry] of Object.entries(index)) {
      const file = join(root, path);
      const info = await stat(file);
      if (!info.isFile() || info.size !== entry.size) return false;
      if (info.mtimeMs === entry.mtimeMs) continue;
      let crc = 0;
      for await (const chunk of createReadStream(file)) crc = crc32(chunk, crc);
      if (crc !== entry.crc) return false;
    }
    return true;
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error instanceof TypeError ||
      (error as NodeJS.ErrnoException).code === "ENOENT"
    )
      return false;
    throw error;
  }
}

async function inspectCache(cacheDir: string) {
  const root = resolve(cacheDir, "dsbench-modeling", revision);
  const missing: Resource[] = [];
  const metadata = join(root, "data.json");
  if (
    !(await stat(metadata, { throwIfNoEntry: false })) ||
    createHash("sha256")
      .update(await readFile(metadata))
      .digest("hex") !== sha256["data.json"]
  )
    missing.push("data.json");
  if (!(await checkExtracted(root))) missing.push("data.zip");
  const exists = await stat(root, { throwIfNoEntry: false });
  const status: DatasetStatus = {
    state: !exists ? "missing" : missing.length ? "incomplete" : "ready",
    cached: 2 - missing.length,
    total: 2,
  };
  return { root, missing, status };
}

async function extract(stage: string, root: string) {
  const tasks = parseCompetitions(
    await readFile(join(root, "data.json"), "utf8"),
  );
  const paths = tasks.flatMap(({ description, inputs, answer }) => [
    description,
    ...inputs.map((file) => file.path),
    answer,
  ]);
  const index = await extractDSBenchArchive(stage, root, paths);
  if (!validIndex(index))
    throw new Error("DSBench Modeling archive index mismatch");
  await writeFile(join(stage, "entries.json"), JSON.stringify(index));
  return [...Object.keys(index), "entries.json"];
}

export function prepareDSBenchModeling(
  cacheDir: string,
  options: PrepareOptions = {},
) {
  return prepareDSBench(cacheDir, options, {
    name: "dsbench-modeling",
    source,
    manifest,
    inspectCache,
    extract,
  });
}

registerDataset("dsbench-modeling", {
  revision,
  prepare: prepareDSBenchModeling,
  inspect: async (cacheDir) => (await inspectCache(cacheDir)).status,
  async open(cacheDir) {
    const { root, status } = await inspectCache(cacheDir);
    if (status.state !== "ready")
      throw new Error(
        "请先运行 statigent eval prepare dsbench-modeling，并使用相同的 --cache-dir",
      );
    return createDSBenchModeling(root);
  },
});
