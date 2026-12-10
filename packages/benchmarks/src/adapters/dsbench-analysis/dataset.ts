import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { unzipSync } from "fflate";
import {
  registerDataset,
  type PrepareOptions,
  type DatasetStatus,
} from "../datasets.js";
import { createDownloadPool } from "../downloads.js";
import { casePaths, createDSBenchAnalysis, parseCases } from "./index.js";
import manifest from "./manifest.json" with { type: "json" };

const { revision, sha256 } = manifest;
const source = `https://huggingface.co/datasets/liqiang888/DSBench/resolve/${revision}/data_analysis/`;
type Resource = keyof typeof sha256;
const resources: Resource[] = ["data.json", "data.zip"];

async function inspectCache(cacheDir: string) {
  const root = resolve(cacheDir, "dsbench-analysis", revision);
  let cached = 0;
  try {
    const bytes = await readFile(join(root, "data.json"));
    if (
      createHash("sha256").update(bytes).digest("hex") === sha256["data.json"]
    ) {
      cached++;
      const hash = createHash("sha256");
      for (const path of parseCases(bytes.toString()).flatMap(casePaths))
        hash.update(
          createHash("sha256")
            .update(await readFile(join(root, path)))
            .digest(),
        );
      // 按清单顺序串接各解包文件的 SHA-256，再计算整体摘要。
      if (hash.digest("hex") === manifest.extractedSha256) cached++;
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
  return { root, status };
}

export async function prepareDSBenchAnalysis(
  cacheDir: string,
  options: PrepareOptions = {},
) {
  const { root, status } = await inspectCache(cacheDir);
  const missing = resources.slice(status.cached);
  const progress = {
    cached: status.cached,
    pending: missing.length,
    completed: 0,
  };
  options.onProgress?.({ ...progress });
  if (!missing.length) return root;

  const parent = dirname(root);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(join(parent, ".prepare-"));
  try {
    await (options.downloads ?? createDownloadPool()).run(
      missing,
      async (name) => {
        const response = await fetch(`${source}${name}?download=true`);
        if (!response.ok)
          throw new Error(
            `DSBench download failed for ${name}: HTTP ${response.status}`,
          );
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== sha256[name])
          throw new Error(`DSBench checksum mismatch for ${name}`);
        await writeFile(join(stage, name), bytes);
        progress.completed++;
        options.onProgress?.({ ...progress });
      },
    );
    const metaDir = status.cached ? root : stage;
    const paths = parseCases(
      await readFile(join(metaDir, "data.json"), "utf8"),
    ).flatMap(casePaths);
    const wanted = new Set(paths);
    const entries = unzipSync(await readFile(join(stage, "data.zip")), {
      filter: (entry) => wanted.has(entry.name),
    });
    for (const path of paths) {
      if (!entries[path])
        throw new Error(`Missing DSBench archive entry: ${path}`);
      await mkdir(dirname(join(stage, path)), { recursive: true });
      await writeFile(join(stage, path), entries[path]);
    }
    // 仅发布校验过的文件，同版本并发准备可安全重试。
    if (!status.cached) paths.push("data.json");
    for (const path of paths) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await rename(join(stage, path), join(root, path));
    }
    if ((await inspectCache(cacheDir)).status.state !== "ready")
      throw new Error("DSBench extracted data checksum mismatch");
    return root;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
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
