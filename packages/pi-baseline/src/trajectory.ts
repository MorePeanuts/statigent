import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FileEntry } from "@earendil-works/pi-coding-agent";
import type { TrajectoryEntry } from "benchmarks";

export function sessionPath(directory: string) {
  return join(directory, "session.jsonl");
}

export async function readTrajectory(
  directory: string,
): Promise<readonly TrajectoryEntry[]> {
  const text = await readFile(sessionPath(directory), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );
  const entries: TrajectoryEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry: FileEntry = JSON.parse(line);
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
