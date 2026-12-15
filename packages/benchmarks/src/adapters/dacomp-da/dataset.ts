import { mkdir, rename, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  registerDataset,
  type DatasetStatus,
  type PrepareOptions,
} from "../datasets.js";
import {
  createDownloadPool,
  downloadFile,
  fileSha256,
  withDownloadLock,
} from "../downloads.js";
import manifest from "./manifest.json" with { type: "json" };
import { createDACompDA } from "./index.js";

const name = "dacomp-da";
const { revision } = manifest;
const source = `https://huggingface.co/datasets/DAComp/dacomp-da/resolve/${revision}/`;
const evaluationSource = `https://huggingface.co/datasets/DAComp/dacomp-da-eval/resolve/${manifest.evaluationRevision}/`;
const entries = Object.entries(manifest.files);

async function inspectCache(cacheDir: string) {
  const root = resolve(cacheDir, name, revision);
  const exists = await stat(root, { throwIfNoEntry: false });
  const missing = [];
  for (const [path, { bytes, sha256 }] of entries) {
    const file = join(root, path);
    const info = exists && (await stat(file, { throwIfNoEntry: false }));
    if (
      !info?.isFile() ||
      info.size !== bytes ||
      (await fileSha256(file)) !== sha256
    )
      missing.push({ path, bytes, sha256 });
  }
  const status: DatasetStatus = {
    state: !exists ? "missing" : missing.length ? "incomplete" : "ready",
    cached: entries.length - missing.length,
    total: entries.length,
  };
  return { root, missing, status };
}

export function prepareDACompDA(
  cacheDir: string,
  options: PrepareOptions = {},
) {
  return withDownloadLock(cacheDir, name, revision, async () => {
    const { root, missing, status } = await inspectCache(cacheDir);
    const progress = {
      cached: status.cached,
      pending: missing.length,
      completed: 0,
    };
    options.onProgress?.({ ...progress });
    if (!missing.length) return root;
    const downloads = options.downloads ?? createDownloadPool();
    await downloads.run(missing, async ({ path, bytes, sha256 }) => {
      const file = join(root, path);
      await mkdir(dirname(file), { recursive: true });
      const partial = file + ".part";
      const url = path.startsWith("evaluation/")
        ? evaluationSource + path.slice("evaluation/".length)
        : source + path;
      await downloadFile(`${url}?download=true`, partial, bytes, sha256);
      await rename(partial, file);
      progress.completed++;
      options.onProgress?.({ ...progress });
    });
    return root;
  });
}

registerDataset(name, {
  revision,
  requiresJudge: "vision",
  prepare: prepareDACompDA,
  inspect: async (cacheDir) => (await inspectCache(cacheDir)).status,
  async open(cacheDir) {
    const { root, status } = await inspectCache(cacheDir);
    if (status.state !== "ready")
      throw new Error(
        "请先运行 statigent eval prepare dacomp-da，并使用相同的 --cache-dir",
      );
    return createDACompDA(root);
  },
});
