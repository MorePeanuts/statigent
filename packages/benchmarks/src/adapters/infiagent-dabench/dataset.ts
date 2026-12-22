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
import {
  createDownloadPool,
  fetchDownload,
  retryDownload,
} from "../downloads.js";
import {
  registerDataset,
  type DatasetStatus,
  type PrepareOptions,
} from "../datasets.js";
import { createInfiAgentDABench } from "./index.js";
import manifest from "./manifest.json" with { type: "json" };

const source = `https://raw.githubusercontent.com/InfiAgent/InfiAgent/${manifest.revision}/examples/DA-Agent/data/`;
const normalizedSha256: Record<string, string> = manifest.normalizedSha256;

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function readCached(path: string) {
  try {
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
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
  const pending = [];
  const originals = [];
  for (const [name, expected] of entries) {
    const bytes = directory && (await readCached(join(destination, name)));
    const actual = bytes && sha256(bytes);
    if (actual === (normalizedSha256[name] ?? expected)) continue;
    // 通过原始校验的旧版 CSV 可就地转换，无需重新下载。
    if (bytes && actual === expected) originals.push({ name, bytes });
    else pending.push({ name, expected });
  }
  const cached = entries.length - pending.length - originals.length;
  const status: DatasetStatus = {
    state: !directory
      ? "missing"
      : cached === entries.length
        ? "ready"
        : "incomplete",
    cached,
    total: entries.length,
  };
  return { destination, pending, originals, status };
}

export async function prepareInfiAgentDABench(
  cacheDir: string,
  options: PrepareOptions = {},
): Promise<string> {
  const { destination, pending, originals, status } =
    await inspectCache(cacheDir);
  const progress = {
    cached: status.total - pending.length,
    pending: pending.length,
    completed: 0,
  };
  options.onProgress?.({ ...progress });
  if (status.state === "ready") return destination;

  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, ".prepare-"));
  async function publish(name: string, bytes: Uint8Array) {
    // 仅清单中的两份原始 CSV 使用单独的 CR 分行。
    const normalized = normalizedSha256[name];
    if (normalized) {
      bytes = bytes.map((byte) => (byte === 0x0d ? 0x0a : byte));
      if (sha256(bytes) !== normalized)
        throw new Error(`DABench normalized checksum mismatch for ${name}`);
    }
    const path = join(staging, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    const target = join(destination, name);
    await mkdir(dirname(target), { recursive: true });
    await rename(path, target);
  }

  try {
    for (const { name, bytes } of originals) await publish(name, bytes);
    const downloads = options.downloads ?? createDownloadPool();
    await downloads.run(pending, async ({ name, expected }) => {
      const bytes = await retryDownload(async () => {
        const response = await fetchDownload(new URL(name, source));
        return new Uint8Array(await response.arrayBuffer());
      });
      if (sha256(bytes) !== expected)
        throw new Error(`DABench checksum mismatch for ${name}`);
      await publish(name, bytes);
      progress.completed++;
      options.onProgress?.({ ...progress });
    });

    return destination;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

registerDataset("infiagent-dabench", {
  revision: `${manifest.revision}-lf-v1`,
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
