import { lstat, mkdir, mkdtemp, realpath, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";

interface InputFile {
  sourcePath: string;
  workspacePath: string;
}
export interface WorkspaceOptions {
  /** 指定持久工作区路径，缺失时创建；省略时创建临时工作区。 */
  directory?: string;
  /** 指定目录必须由本次创建，已存在时报错。 */
  exclusive?: boolean;
  files?: readonly InputFile[];
  /** 显式启用任务的 notebook 会话，默认关闭。 */
  notebook?: boolean;
}

export async function createWorkspaceDirectory(options: WorkspaceOptions) {
  if (options.directory !== undefined) {
    if (options.exclusive) {
      await mkdir(dirname(options.directory), { recursive: true });
      await mkdir(options.directory);
    } else {
      await mkdir(options.directory, { recursive: true });
    }
  }
  return await realpath(
    options.directory ?? (await mkdtemp(join(tmpdir(), "statigent-"))),
  );
}

export async function workspacePath(
  cwd: string,
  path: string,
): Promise<string> {
  const parts = normalize(path).split(sep);
  if (isAbsolute(path) || parts[0] === "..")
    throw new Error("路径超出任务工作区");
  let current = cwd;
  for (const part of parts) {
    current = join(current, part);
    const entry = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (entry?.isSymbolicLink())
      throw new Error("工作区文件操作不支持符号链接");
  }
  return current;
}

export async function prepareInputs(
  cwd: string,
  files: readonly InputFile[],
  prepareFile: (file: InputFile, path: string) => Promise<void>,
) {
  const copied: string[] = [];
  const createdInputDirs: string[] = [];
  async function removeCopiedInputs() {
    for (const path of copied) {
      try {
        // 工具可能已删除输入，或把父目录换成了指向工作区外的链接。
        if ((await realpath(dirname(path))) !== dirname(path)) continue;
        if (!(await lstat(path)).isDirectory()) await rm(path, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    // 先清理子目录；rmdir 会保留含有任务产物的目录。
    for (const dir of createdInputDirs.sort((a, b) => b.length - a.length)) {
      try {
        if ((await realpath(dir)) === dir) await rmdir(dir);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (
          code !== "ENOENT" &&
          code !== "ENOTEMPTY" &&
          code !== "ENOTDIR" &&
          code !== "EEXIST"
        )
          throw error;
      }
    }
  }

  try {
    for (const file of files) {
      const path = await workspacePath(cwd, file.workspacePath);
      const parent = dirname(path);
      const firstCreated = await mkdir(parent, { recursive: true });
      if (firstCreated) {
        // 递归 mkdir 返回首个新建目录，其上层目录属于原工作区。
        for (let dir = parent; ; dir = dirname(dir)) {
          createdInputDirs.push(dir);
          if (dir === firstCreated) break;
        }
      }
      await prepareFile(file, path);
      copied.push(path);
    }
  } catch (error) {
    await removeCopiedInputs();
    throw error;
  }

  return removeCopiedInputs;
}
