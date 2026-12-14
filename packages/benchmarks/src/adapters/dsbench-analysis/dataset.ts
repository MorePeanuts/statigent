import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  registerDataset,
  type PrepareOptions,
  type DatasetStatus,
} from "../datasets.js";
import { extractDSBenchArchive, prepareDSBench } from "../dsbench.js";
import { casePaths, createDSBenchAnalysis, parseCases } from "./index.js";
import manifest from "./manifest.json" with { type: "json" };

const { revision, sha256 } = manifest;
const source = `https://huggingface.co/datasets/liqiang888/DSBench/resolve/${revision}/data_analysis/`;
type Resource = keyof typeof sha256;
const resources: Resource[] = ["data.json", "data.zip"];

async function checkExtracted(root: string, paths: string[]) {
  // 按清单顺序串接各解包文件的 SHA-256，再计算整体摘要。
  const hash = createHash("sha256");
  for (const path of paths)
    hash.update(
      createHash("sha256")
        .update(await readFile(join(root, path)))
        .digest(),
    );
  return hash.digest("hex") === manifest.extractedSha256;
}

async function inspectCache(cacheDir: string) {
  const root = resolve(cacheDir, "dsbench-analysis", revision);
  let cached = 0;
  try {
    const bytes = await readFile(join(root, "data.json"));
    if (
      createHash("sha256").update(bytes).digest("hex") === sha256["data.json"]
    ) {
      cached++;
      const paths = parseCases(bytes.toString()).flatMap(casePaths);
      if (await checkExtracted(root, paths)) cached++;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const exists = await stat(root, { throwIfNoEntry: false });
  const status: DatasetStatus = {
    state: !exists ? "missing" : cached === 2 ? "ready" : "incomplete",
    cached,
    total: 2,
  };
  return { root, status, missing: resources.slice(cached) };
}

async function extract(stage: string, root: string) {
  const paths = parseCases(
    await readFile(join(root, "data.json"), "utf8"),
  ).flatMap(casePaths);
  await extractDSBenchArchive(stage, root, paths);
  if (!(await checkExtracted(stage, paths)))
    throw new Error("DSBench extracted data checksum mismatch");
  return paths;
}

export function prepareDSBenchAnalysis(
  cacheDir: string,
  options: PrepareOptions = {},
) {
  return prepareDSBench(cacheDir, options, {
    name: "dsbench-analysis",
    source,
    manifest,
    inspectCache,
    extract,
  });
}

registerDataset("dsbench-analysis", {
  requiresJudge: true,
  revision,
  prepare: prepareDSBenchAnalysis,
  inspect: async (cacheDir) => (await inspectCache(cacheDir)).status,
  async open(cacheDir, judge) {
    const { root, status } = await inspectCache(cacheDir);
    if (status.state !== "ready")
      throw new Error(
        "请先运行 statigent eval prepare dsbench-analysis，并使用相同的 --cache-dir",
      );
    return createDSBenchAnalysis(root, judge);
  },
});
