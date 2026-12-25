import { lstat, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import type { JudgeImage } from "../../judges/types.js";

// 逐级检查，避免通过目录或文件的符号链接读取工作区外的内容。
async function regularFile(dir: string, name: string) {
  try {
    const parts = name.split("/");
    const file = parts.pop()!;
    for (const part of parts) {
      dir = join(dir, part);
      if (!(await lstat(dir)).isDirectory()) return false;
    }
    return (await lstat(join(dir, file))).isFile();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENAMETOOLONG") return false;
    throw error;
  }
}

export async function readReport(dir: string) {
  if (!(await regularFile(dir, "final_result.md"))) return "";
  return (await readFile(join(dir, "final_result.md"), "utf8")).trim();
}

// PNG 签名、首块长度及 IHDR 标识。直接读宽高，合规图片无需解码。
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const maxSide = 4096;

async function judgePng(path: string) {
  const data = await readFile(path);
  if (data.length < 33 || !data.subarray(0, pngHeader.length).equals(pngHeader))
    return;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (!width || !height) return;
  const longest = Math.max(width, height);
  if (longest <= maxSide) return data;

  // 限制作答图片解码时的内存占用。当前参考图最大约 3450 万像素。
  if (width * height > 40_000_000)
    throw new Error(`PNG 超出解码上限 (${width}×${height}): ${path}`);
  const { PhotonImage, resize, SamplingFilter } =
    await import("@silvia-odwyer/photon-node");
  const scale = (side: number) =>
    Math.max(1, Math.round((side * maxSide) / longest));
  const image = PhotonImage.new_from_byteslice(data);
  let resized;
  try {
    resized = resize(
      image,
      scale(width),
      scale(height),
      SamplingFilter.Triangle,
    );
    return Buffer.from(resized.get_bytes());
  } finally {
    resized?.free();
    image.free();
  }
}

export async function reportImages(
  dir: string,
  report: string,
  owner: "candidate" | "reference",
) {
  const images: JudgeImage[] = [];
  const seen = new Set<string>();
  for (const [, link] of report.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
    const raw = link.trim();
    if (
      !/\.png$/i.test(raw) ||
      posix.isAbsolute(raw) ||
      /[:\\\0]/.test(raw) ||
      raw.split("/").includes("..")
    )
      continue;
    const name = posix.normalize(raw);
    if (seen.has(name) || !(await regularFile(dir, name))) continue;
    seen.add(name);
    const data = await judgePng(join(dir, name));
    if (!data) continue;
    images.push({
      label: JSON.stringify({ owner, filename: name }),
      mimeType: "image/png",
      data: data.toString("base64"),
    });
  }
  return images;
}
