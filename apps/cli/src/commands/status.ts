import { datasets } from "benchmarks";
import { defineCommand } from "citty";
import { cacheDirArg } from "./prepare.js";

const labels = { ready: "已就绪", missing: "未准备", incomplete: "需修复" };

export const status = defineCommand({
  meta: { name: "status", description: "校验并显示本地数据集缓存状态" },
  args: { "cache-dir": cacheDirArg },
  async run({ args }) {
    for (const [name, dataset] of datasets) {
      const { state, cached, total } = await dataset.inspect(args["cache-dir"]);
      const action =
        state === "ready"
          ? ""
          : args["cache-dir"] === cacheDirArg.default
            ? `  运行 statigent eval prepare ${name}`
            : "  请使用相同的 --cache-dir 运行 prepare";
      console.log(
        `${name}  ${labels[state]}  ${cached}/${total} 文件有效${action}`,
      );
    }
  },
});
