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
