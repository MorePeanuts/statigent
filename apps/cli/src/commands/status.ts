import { datasets } from "benchmarks";
import { Command } from "commander";
import { cacheDirOption, defaultCacheDir } from "./prepare.js";

const labels = { ready: "已就绪", missing: "未准备", incomplete: "需修复" };

export const status = new Command("status")
  .description("校验并显示本地数据集缓存状态")
  .addOption(cacheDirOption())
  .action(async ({ cacheDir }: { cacheDir: string }) => {
    for (const [name, dataset] of datasets) {
      const { state, cached, total } = await dataset.inspect(cacheDir);
      const action =
        state === "ready"
          ? ""
          : cacheDir === defaultCacheDir
            ? `  运行 statigent eval prepare ${name}`
            : "  请使用相同的 --cache-dir 运行 prepare";
      console.log(
        `${name}  ${labels[state]}  ${cached}/${total} 文件有效${action}`,
      );
    }
  });
