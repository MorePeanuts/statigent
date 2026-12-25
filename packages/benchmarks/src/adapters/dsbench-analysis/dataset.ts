import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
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

// 保留上游文件，单独准备作答所需的背景和前题，裁判仍只读取当前小题。
async function buildContext(root: string) {
  const text = (id: string) =>
    readFile(join(root, "data", id + ".txt"), "utf8");
  const context: Record<string, string> = {
    "00000001": (await text("00000001/introduction")).replace(
      "Questions 5, 11 and 13",
      "Questions 10, 16 and 18",
    ),
    "00000026": (await text("00000026/introduction"))
      .replace("Questions 27 to 29", "Questions 1 to 3")
      .replace("Questions 30 to 31", "Questions 4 to 5")
      .replace("Questions 32 to 35", "Questions 6 to 9")
      .replace("Questions 32 to 37", "Questions 6 to 11"),
    "00000028": (await text("00000028/introduction"))
      .replace("questions 43 to 48", "questions 1 to 6")
      .replace("questions 49 to 52", "questions 7 to 10"),
  };
  for (const [id, previous, targets] of [
    ["00000002", 14, [15]],
    ["00000026", 6, [7, 8, 9]],
    ["00000026", 10, [11]],
    ["00000030", 6, [7]],
  ] as const) {
    const question = await text(`${id}/question${previous}`);
    for (const target of targets)
      context[`${id}/question${target}`] = question.trim();
  }
  return JSON.stringify(context, null, 2);
}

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

async function contextReady(root: string) {
  const file = join(root, "context.json");
  return (
    !!(await stat(file, { throwIfNoEntry: false })) &&
    createHash("sha256")
      .update(await readFile(file))
      .digest("hex") === manifest.contextSha256
  );
}

async function inspectPrepared(cacheDir: string) {
  const { root, status } = await inspectCache(cacheDir);
  if (status.state === "ready" && !(await contextReady(root))) {
    status.state = "incomplete";
    status.cached--;
  }
  return { root, status };
}

export async function prepareDSBenchAnalysis(
  cacheDir: string,
  options: PrepareOptions = {},
) {
  const root = await prepareDSBench(cacheDir, options, {
    name: "dsbench-analysis",
    source,
    manifest,
    inspectCache,
    extract,
  });
  if (!(await contextReady(root))) {
    const context = await buildContext(root);
    if (
      createHash("sha256").update(context).digest("hex") !==
      manifest.contextSha256
    )
      throw new Error("DSBench Analysis context checksum mismatch");
    const temp = join(root, `context-${randomUUID()}.tmp`);
    await writeFile(temp, context);
    await rename(temp, join(root, "context.json"));
  }
  return root;
}

registerDataset("dsbench-analysis", {
  requiresJudge: true,
  revision: `${revision}-context-v2`,
  prepare: prepareDSBenchAnalysis,
  inspect: async (cacheDir) => (await inspectPrepared(cacheDir)).status,
  async open(cacheDir) {
    const { root, status } = await inspectPrepared(cacheDir);
    if (status.state !== "ready")
      throw new Error(
        "请先运行 statigent eval prepare dsbench-analysis，并使用相同的 --cache-dir",
      );
    return createDSBenchAnalysis(root);
  },
});
