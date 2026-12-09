import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { registerDataset } from "../datasets.js";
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

/** cacheDir 是各 benchmark 共用的缓存根目录。返回经过校验的 DABench 版本目录。 */
export async function prepareInfiAgentDABench(
  cacheDir: string,
): Promise<string> {
  const parent = resolve(cacheDir, "infiagent-dabench");
  const destination = join(parent, manifest.revision);
  const missing = [];
  for (const [name, expected] of Object.entries(manifest.sha256)) {
    if (!(await isCached(join(destination, name), expected)))
      missing.push({ name, expected });
  }
  if (!missing.length) return destination;

  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, ".prepare-"));
  try {
    for (const { name, expected } of missing) {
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
    }

    if (missing.length === Object.keys(manifest.sha256).length) {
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

registerDataset("infiagent-dabench", prepareInfiAgentDABench);
