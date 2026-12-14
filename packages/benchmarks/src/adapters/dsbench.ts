import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { openPromise } from "yauzl";
import type { DatasetStatus, PrepareOptions } from "./datasets.js";
import {
  createDownloadPool,
  downloadFile,
  withDownloadLock,
} from "./downloads.js";

type Resource = "data.json" | "data.zip";

export type EntryIndex = Record<
  string,
  { size: number; crc: number; mtimeMs: number }
>;

export async function extractDSBenchArchive(
  stage: string,
  root: string,
  paths: readonly string[],
) {
  const wanted = new Set(paths);
  const index: EntryIndex = {};
  const archive = await openPromise(join(root, "data.zip.part"));
  for await (const entry of archive.eachEntry()) {
    if (!wanted.delete(entry.fileName)) continue;
    const file = join(stage, entry.fileName);
    await mkdir(dirname(file), { recursive: true });
    const stream = await archive.openReadStreamPromise(entry);
    let crc = 0;
    stream.on("data", (chunk) => {
      crc = crc32(chunk, crc);
    });
    await pipeline(stream, createWriteStream(file));
    if (crc !== entry.crc32)
      throw new Error(`DSBench CRC mismatch for ${entry.fileName}`);
    const { size, mtimeMs } = await stat(file);
    index[entry.fileName] = { size, crc, mtimeMs };
  }
  if (wanted.size)
    throw new Error(
      `Missing DSBench archive entry: ${wanted.values().next().value}`,
    );
  return index;
}

interface DSBenchDataset {
  name: string;
  source: string;
  manifest: {
    revision: string;
    bytes: Record<Resource, number>;
    sha256: Record<Resource, string>;
  };
  inspectCache(cacheDir: string): Promise<{
    root: string;
    missing: Resource[];
    status: DatasetStatus;
  }>;
  extract(stage: string, root: string): Promise<string[]>;
}

export async function prepareDSBench(
  cacheDir: string,
  options: PrepareOptions,
  dataset: DSBenchDataset,
) {
  return withDownloadLock(
    cacheDir,
    dataset.name,
    dataset.manifest.revision,
    () => prepareLocked(cacheDir, options, dataset),
  );
}

async function prepareLocked(
  cacheDir: string,
  options: PrepareOptions,
  { inspectCache, extract, source, manifest }: DSBenchDataset,
) {
  const { root, missing, status } = await inspectCache(cacheDir);
  const progress = {
    cached: status.cached,
    pending: missing.length,
    completed: 0,
  };
  options.onProgress?.({ ...progress });
  if (!missing.length) return root;

  await mkdir(root, { recursive: true });
  const downloads = options.downloads ?? createDownloadPool();
  await downloads.run(missing, async (name) => {
    const partial = join(root, name + ".part");
    await downloadFile(
      `${source}${name}?download=true`,
      partial,
      manifest.bytes[name],
      manifest.sha256[name],
    );
    if (name === "data.json") await rename(partial, join(root, name));
    progress.completed++;
    options.onProgress?.({ ...progress });
  });
  if (!missing.includes("data.zip")) return root;

  // 只清理解压暂存目录。下载中断或解压失败时保留版本目录里的压缩包。
  const stage = await mkdtemp(join(dirname(root), ".prepare-"));
  try {
    const paths = await extract(stage, root);
    for (const path of paths) {
      const destination = join(root, path);
      await mkdir(dirname(destination), { recursive: true });
      await rename(join(stage, path), destination);
    }
    await rm(join(root, "data.zip.part"));
    return root;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
