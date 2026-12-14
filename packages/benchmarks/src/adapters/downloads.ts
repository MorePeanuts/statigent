import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";

export class InterruptedDownload extends Error {}

export async function fetchDownload(url: string | URL, headers?: Headers) {
  const response = await fetch(url, { headers });
  if (response.ok && response.body) return response;
  await response.body?.cancel();
  const { status } = response;
  const message = `HTTP ${status} (${url})`;
  if (status === 408 || status === 429 || status >= 500)
    throw new InterruptedDownload(message);
  throw new Error(message);
}

// 重试范围包括读取响应体。fetch 在连接失败或传输中断时会抛出 TypeError。
export async function retryDownload<T>(transfer: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transfer();
    } catch (error) {
      if (
        attempt >= 3 ||
        !(error instanceof TypeError || error instanceof InterruptedDownload)
      )
        throw error;
      await delay(1000 * 2 ** attempt);
    }
  }
}

// 同一次 prepare 中的所有数据集共享这五个下载名额。
const concurrency = 5;

export function createDownloadPool() {
  let available = concurrency;
  const waiting: Array<() => void> = [];

  async function acquire() {
    if (available > 0) {
      available--;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  return {
    async run<T>(items: readonly T[], download: (item: T) => Promise<void>) {
      // 每次 run 处理一个数据集，多个 worker 从同一迭代器领取文件。
      const pending = items.values();
      let failed = false;
      async function worker() {
        for (const item of pending) {
          await acquire();
          try {
            if (failed) return;
            await download(item);
          } catch (error) {
            failed = true;
            throw error;
          } finally {
            // 有任务排队时，把当前名额直接交给队首。
            const next = waiting.shift();
            if (next) next();
            else available++;
          }
        }
      }
      // 已开始的写入必须全部结束，调用方才能安全清理暂存目录。
      const workers = Array.from(
        { length: Math.min(concurrency, items.length) },
        worker,
      );
      const results = await Promise.allSettled(workers);
      for (const result of results)
        if (result.status === "rejected") throw result.reason;
    },
  };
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

export async function fileSha256(path: string) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

export async function downloadFile(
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
      `下载失败（${error instanceof Error ? error.message : error}），已保存 ${saved}/${size} 字节至 ${path}，重新运行 prepare 可续传`,
      { cause: error },
    );
  }
  // 进程可能在下载完成、校验或解压期间退出，重试时直接校验整个文件。
  if ((await fileSha256(path)) !== expectedSha256) {
    await rm(path);
    throw new Error(`文件校验失败：${path}，重新运行 prepare 将从头下载`);
  }
}

export async function withDownloadLock(
  cacheDir: string,
  name: string,
  revision: string,
  prepare: () => Promise<string>,
) {
  // 同一版本共用断点文件。进程退出时由操作系统释放独占锁。
  const parent = resolve(cacheDir, name);
  await mkdir(parent, { recursive: true });
  const lock = new DatabaseSync(join(parent, `.${revision}.sqlite`));
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5)
        throw new Error(`另一个进程正在准备 ${name} 数据集`);
      throw error;
    }
    return await prepare();
  } finally {
    lock.close();
  }
}
