import { readFile } from "node:fs/promises";
import type { FileEntry } from "@earendil-works/pi-coding-agent";
import type { TrajectoryEntry } from "benchmarks";

export async function readSessionEntries(
  sessionFile: string,
): Promise<FileEntry[]> {
  const text = await readFile(sessionFile, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

export function publicTrajectory(
  session: readonly FileEntry[],
): TrajectoryEntry[] {
  const entries: TrajectoryEntry[] = [];
  for (const entry of session) {
    if (entry.type !== "message") continue;
    const { message } = entry;
    if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type === "text")
          entries.push({ type: "assistant", text: block.text });
        if (block.type === "toolCall")
          entries.push({
            type: "toolCall",
            name: block.name,
            arguments: block.arguments,
          });
      }
    } else if (message.role === "toolResult") {
      for (const block of message.content) {
        if (block.type === "text")
          entries.push({
            type: "toolResult",
            name: message.toolName,
            content: block.text,
          });
      }
    }
  }
  return entries;
}

export async function readSessionTrajectory(
  sessionFile: string,
): Promise<readonly TrajectoryEntry[]> {
  return publicTrajectory(await readSessionEntries(sessionFile));
}
