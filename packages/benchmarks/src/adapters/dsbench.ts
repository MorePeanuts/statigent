import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { openPromise } from "yauzl";
import type { DatasetStatus, PrepareOptions } from "./datasets.js";
import {
  createDownloadPool,
  fetchDownload,
  InterruptedDownload,
  retryDownload,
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

async function transfer(
  url: string,
  path: string,
  offset: number,
  size: number,
) {
  const headers = new Headers({ "Accept-Encoding": "identity" });
  if (offset) headers.set("Range", `bytes=${offset}-`);
  const response = await fetchDownload(url, headers);
  const { status, body } = response;
  if (!body || (status !== 200 && status !== 206)) {
    await body?.cancel();
    throw new Error(`Unexpected HTTP status: ${status}`);
  }
  if (
    status === 206 &&
    response.headers.get("content-range") !==
      `bytes ${offset}-${size - 1}/${size}`
  ) {
    await body.cancel();
    throw new Error(
      `Unexpected Content-Range: ${response.headers.get("content-range")}`,
    );
  }

  // 服务端忽略 Range 返回完整文件时，跳过已保存的前缀，避免覆盖或重复追加。
  let position = status === 206 ? offset : 0;
  await pipeline(
    body,
    async function* (chunks) {
      for await (const chunk of chunks) {
        const skip = Math.max(0, offset - position);
        position += chunk.length;
        if (position > size)
          throw new Error("Response exceeds expected file size");
        if (skip < chunk.length) yield chunk.subarray(skip);
      }
    },
    createWriteStream(path, { flags: "a" }),
  );
  if (position < size) throw new InterruptedDownload("Incomplete response");
}

async function downloadFile(
  url: string,
  path: string,
  size: number,
  expectedSha256: string,
) {
  try {
    await retryDownload(async () => {
      const offset = (await stat(path, { throwIfNoEntry: false }))?.size ?? 0;
      if (offset < size) await transfer(url, path, offset, size);
    });
  } catch (error) {
    const saved = (await stat(path, { throwIfNoEntry: false }))?.size ?? 0;
    throw new Error(
      `DSBench 下载失败（${error instanceof Error ? error.message : error}），已保存 ${saved}/${size} 字节至 ${path}，重新运行 prepare 可续传`,
      { cause: error },
    );
  }
  // 进程可能在下载完成、校验或解压期间退出，重试时直接校验整个文件。
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  if (hash.digest("hex") !== expectedSha256) {
    await rm(path);
    throw new Error(
      `DSBench 文件校验失败：${path}，重新运行 prepare 将从头下载`,
    );
  }
}

export async function prepareDSBench(
  cacheDir: string,
  options: PrepareOptions,
  dataset: DSBenchDataset,
) {
  // 同一版本共用断点文件。进程退出时由操作系统释放独占锁。
  const parent = resolve(cacheDir, dataset.name);
  await mkdir(parent, { recursive: true });
  const lock = new DatabaseSync(
    join(parent, `.${dataset.manifest.revision}.sqlite`),
  );
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5)
        throw new Error(`另一个进程正在准备 ${dataset.name} 数据集`);
      throw error;
    }
    return await prepareLocked(cacheDir, options, dataset);
  } finally {
    lock.close();
  }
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
