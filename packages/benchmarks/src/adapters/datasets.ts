type PrepareDataset = (cacheDir: string) => Promise<string>;

const registry = new Map<string, PrepareDataset>();
export const datasets: ReadonlyMap<string, PrepareDataset> = registry;

export function registerDataset(name: string, prepare: PrepareDataset): void {
  if (name === "all")
    throw new Error("'all' is reserved for preparing all datasets");
  if (registry.has(name))
    throw new Error(`Dataset already registered: ${name}`);
  registry.set(name, prepare);
}
