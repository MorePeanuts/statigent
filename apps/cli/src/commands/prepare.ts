import { fileURLToPath } from "node:url";
import { createDownloadPool, datasets } from "benchmarks";
import cliProgress, { type SingleBar } from "cli-progress";
import { Command, Option } from "commander";

export const defaultCacheDir = fileURLToPath(
  new URL("../../../../.cache/benchmarks/", import.meta.url),
);

export function cacheDirOption() {
  return new Option(
    "--cacheDir, --cache-dir <dir>",
    "评测数据缓存根目录",
  ).default(defaultCacheDir);
}

const choices = [...datasets.keys(), "all"].join(", ");

export const prepare = new Command("prepare")
  .description("下载并校验评测数据")
  .argument("<benchmark>", `数据集名称（${choices}）。all 准备全部数据集`)
  .addOption(cacheDirOption())
  .action(async (benchmark: string, { cacheDir }: { cacheDir: string }) => {
    const selected = benchmark === "all" ? [...datasets.keys()] : [benchmark];
    const downloads = createDownloadPool();
    const bars = process.stderr.isTTY
      ? new cliProgress.MultiBar({
          stream: process.stderr,
          format:
            "{name}  [{bar}]  {value}/{total}  缓存命中 {cached}  {phase}",
          hideCursor: null,
          linewrap: null,
        })
      : undefined;
    const results = await Promise.allSettled(
      selected.map(async (name) => {
        const dataset = datasets.get(name);
        if (!dataset)
          throw new Error(`未知 benchmark：${name}。可用选项为 ${choices}。`);
        let bar: SingleBar | undefined;
        let cached = 0;
        let downloaded = 0;
        try {
          const path = await dataset.prepare(cacheDir, {
            downloads,
            onProgress(progress) {
              cached = progress.cached;
              downloaded = progress.completed;
              if (!progress.pending) return;
              bar ??= bars?.create(progress.pending, 0, {
                name,
                cached,
                phase: "下载中",
              });
              bar?.update(downloaded);
            },
          });
          bar?.update(downloaded, { phase: "已就绪" });
          return { name, path, cached, downloaded };
        } catch (error) {
          bar?.update(downloaded, { phase: "失败" });
          throw error;
        }
      }),
    );
    bars?.stop();
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected") {
        const reason = result.reason;
        console.error(
          `${selected[i]}  失败  ${reason instanceof Error ? reason.message : String(reason)}`,
        );
        process.exitCode = 1;
      } else {
        const { name, path, cached, downloaded } = result.value;
        console.error(
          `${name}  已就绪  缓存命中 ${cached}  下载 ${downloaded}`,
        );
        console.log(path);
      }
    }
  });
