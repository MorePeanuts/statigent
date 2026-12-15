import { lstat, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { JudgeImage } from "../../judges/types.js";

async function regularFile(path: string) {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function readReport(dir: string) {
  const path = join(dir, "final_result.md");
  if (!(await regularFile(path))) return "";
  return (await readFile(path, "utf8")).trim();
}

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

export async function reportImages(
  dir: string,
  report: string,
  owner: "candidate" | "reference",
) {
  const images: JudgeImage[] = [];
  const seen = new Set<string>();
  for (const [, link] of report.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
    // 仅采集同目录的普通 PNG 文件。报告内容不可信，不能跟随符号链接或外部 URL。
    const name = link.trim().replace(/^\.\//, "");
    if (
      name !== basename(name) ||
      !/\.png$/i.test(name) ||
      name.includes("\0") ||
      seen.has(name)
    )
      continue;
    seen.add(name);
    const path = join(dir, name);
    if (!(await regularFile(path))) continue;
    const data = await readFile(path);
    if (!data.subarray(0, pngSignature.length).equals(pngSignature)) continue;
    images.push({
      label: JSON.stringify({ owner, filename: name }),
      mimeType: "image/png",
      data: data.toString("base64"),
    });
  }
  return images;
}
