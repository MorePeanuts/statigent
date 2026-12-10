import type { Benchmark } from "../types.js";
import type { createDownloadPool } from "./downloads.js";

export interface DatasetStatus {
  state: "ready" | "missing" | "incomplete";
  cached: number;
  total: number;
}

export interface DownloadProgress {
  cached: number;
  pending: number;
  completed: number;
}

export interface PrepareOptions {
  downloads?: ReturnType<typeof createDownloadPool>;
  onProgress?: (progress: DownloadProgress) => void;
}

type ScoredBenchmark = Benchmark<unknown, unknown, unknown>;
type TaskLoader = Pick<ScoredBenchmark, "id" | "loadTasks">;

interface Dataset {
  revision: string;
  open(cacheDir: string): Promise<ScoredBenchmark | TaskLoader>;
  inspect(cacheDir: string): Promise<DatasetStatus>;
  prepare(cacheDir: string, options?: PrepareOptions): Promise<string>;
}

const registry = new Map<string, Dataset>();
export const datasets: ReadonlyMap<string, Dataset> = registry;

export function registerDataset(name: string, dataset: Dataset): void {
  if (name === "all")
    throw new Error("'all' is reserved for preparing all datasets");
  if (registry.has(name))
    throw new Error(`Dataset already registered: ${name}`);
  registry.set(name, dataset);
}
