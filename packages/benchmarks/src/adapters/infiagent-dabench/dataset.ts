import { createHash } from "node:crypto";
import {
  stat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createDownloadPool } from "../downloads.js";
import {
  registerDataset,
  type DatasetStatus,
  type PrepareOptions,
} from "../datasets.js";
import { createInfiAgentDABench } from "./index.js";
import manifest from "./manifest.json" with { type: "json" };

const source = `https://raw.githubusercontent.com/InfiAgent/InfiAgent/${manifest.revision}/examples/DA-Agent/data/`;

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function isCached(path: string, expected: string): Promise<boolean> {
  try {
    return sha256(await readFile(path)) === expected;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function inspectCache(cacheDir: string) {
  const destination = resolve(cacheDir, "infiagent-dabench", manifest.revision);
  const entries = Object.entries(manifest.sha256);
  const directory = await stat(destination).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  const missing = [];
  for (const [name, expected] of entries) {
    if (!directory || !(await isCached(join(destination, name), expected)))
      missing.push({ name, expected });
  }
  const status: DatasetStatus = {
    state: !directory ? "missing" : missing.length ? "incomplete" : "ready",
    cached: entries.length - missing.length,
    total: entries.length,
  };
  return { destination, missing, status };
}

export async function prepareInfiAgentDABench(
  cacheDir: string,
  options: PrepareOptions = {},
): Promise<string> {
  const { destination, missing, status } = await inspectCache(cacheDir);
  const progress = {
    cached: status.cached,
    pending: missing.length,
    completed: 0,
  };
  options.onProgress?.({ ...progress });
  if (!missing.length) return destination;

  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, ".prepare-"));
  try {
    const downloads = options.downloads ?? createDownloadPool();
    await downloads.run(missing, async ({ name, expected }) => {
      const response = await fetch(new URL(name, source));
      if (!response.ok)
        throw new Error(
          `DABench download failed for ${name}: HTTP ${response.status}`,
        );
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (sha256(bytes) !== expected)
        throw new Error(`DABench checksum mismatch for ${name}`);
      const path = join(staging, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      progress.completed++;
      options.onProgress?.({ ...progress });
    });

    if (missing.length === status.total) {
      try {
        await rename(staging, destination);
        return destination;
      } catch (error) {
        // Another caller or an incomplete cache may already occupy this directory.
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
      }
    }
    for (const { name } of missing) {
      const path = join(destination, name);
      await mkdir(dirname(path), { recursive: true });
      await rename(join(staging, name), path);
    }
    return destination;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

registerDataset("infiagent-dabench", {
  revision: manifest.revision,
  async open(cacheDir) {
    const { destination, status } = await inspectCache(cacheDir);
    if (status.state !== "ready")
      throw new Error(
        "数据集尚未就绪，请使用相同的 --cache-dir 运行 statigent eval prepare infiagent-dabench",
      );
    return createInfiAgentDABench(destination);
  },
  inspect: async (cacheDir) => (await inspectCache(cacheDir)).status,
  prepare: prepareInfiAgentDABench,
});
