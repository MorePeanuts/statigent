import { fileURLToPath } from "node:url";
import { datasets } from "benchmarks";
import { defineCommand } from "citty";

const defaultCacheDir = fileURLToPath(
  new URL("../../../../.cache/benchmarks/", import.meta.url),
);
const choices = [...datasets.keys(), "all"].join(", ");

export const prepare = defineCommand({
  meta: { name: "prepare", description: "下载并校验评测数据" },
  args: {
    benchmark: {
      type: "positional",
      required: true,
      description: `数据集名称（${choices}）。all 准备全部数据集`,
    },
    "cache-dir": {
      type: "string",
      default: defaultCacheDir,
      description: "评测数据缓存根目录",
    },
  },
  async run({ args }) {
    const selected =
      args.benchmark === "all" ? [...datasets.keys()] : [args.benchmark];
    for (const name of selected) {
      const prepareDataset = datasets.get(name);
      if (!prepareDataset)
        throw new Error(`未知 benchmark：${name}。可用选项为 ${choices}。`);
      const datasetDir = await prepareDataset(args["cache-dir"]);
      console.log(datasetDir);
    }
  },
});
