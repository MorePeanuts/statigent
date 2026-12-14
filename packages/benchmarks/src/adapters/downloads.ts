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
