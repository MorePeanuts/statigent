import { join } from "node:path";
import type { FileEntry } from "@earendil-works/pi-coding-agent";
import {
  publicTrajectory,
  readSessionEntries,
  type SessionUsage,
} from "agent-runtime";
import type { TrajectoryEntry } from "benchmarks";
import { finalReply } from "./session.js";
import { investigationEnd, investigationStart } from "./investigator.js";

export interface Investigation {
  type: "investigation";
  index: number;
  toolCallId: string;
  request: string;
  entries: TrajectoryEntry[];
  response: string;
  usage: SessionUsage;
}

// 每段调查与 Analyst 的一个成功工具结果一一对应。按执行顺序读取，
// 即使提供商在不同轮次复用工具 ID，也不会把多轮调查拼成一段。
function* investigations(entries: FileEntry[]) {
  let start: { index: number; toolCallId: string; offset: number } | undefined;
  let count = 0;
  for (const [i, entry] of entries.entries()) {
    if (entry.type === "message" && !start && entry.message.role !== "system")
      throw new Error("调查消息缺少对应的开始标记");
    if (entry.type !== "custom") continue;
    if (entry.customType === investigationStart) {
      const data = entry.data as Partial<Investigation> | undefined;
      if (start || data?.index !== count + 1 || !data.toolCallId)
        throw new Error("调查开始标记缺失或顺序错误");
      count++;
      start = { index: count, toolCallId: data.toolCallId, offset: i + 1 };
    } else if (entry.customType === investigationEnd) {
      const data = entry.data as
        (Partial<Investigation> & { status: string }) | undefined;
      if (
        !start ||
        data?.toolCallId !== start.toolCallId ||
        data.index !== start.index ||
        data.status !== "completed" ||
        !data.usage
      )
        throw new Error("调查未完成或结束标记不匹配");
      const segment = entries.slice(start.offset, i);
      const reply = finalReply(segment);
      // 最后一条回复已经作为 Analyst 的工具结果出现，保留此前的公开计算过程。
      yield {
        index: start.index,
        toolCallId: start.toolCallId,
        usage: data.usage,
        entries: publicTrajectory(segment.slice(0, reply.index)),
        response: reply.text,
      };
      start = undefined;
    }
  }
  if (start) throw new Error(`第 ${start.index} 次调查缺少结束标记`);
}

/** 保留 Analyst 的调用顺序，将成功的 investigate 结果展开为嵌套的调查。 */
export async function readCollaboration(
  directory: string,
): Promise<(TrajectoryEntry | Investigation)[]> {
  const sessions = join(directory, "sessions");
  const analyst = await readSessionEntries(join(sessions, "analyst.jsonl"));
  finalReply(analyst);
  const rounds = investigations(
    await readSessionEntries(join(sessions, "investigator.jsonl")),
  );
  const timeline: (TrajectoryEntry | Investigation)[] = [];
  const pending = new Map<string, unknown>();
  for (const entry of analyst) {
    if (entry.type !== "message") continue;
    const { message } = entry;
    if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type === "toolCall" && block.name === "investigate") {
          if (pending.has(block.id)) throw new Error("调查调用 ID 重复");
          pending.set(block.id, block.arguments.request);
        }
      }
    }
    if (message.role === "toolResult" && message.toolName === "investigate") {
      const id = message.toolCallId;
      const request = pending.get(id);
      if (!pending.delete(id)) throw new Error(`调查结果缺少对应调用：${id}`);
      // 被工具参数校验拒绝的请求没有进入调查会话，保留原错误文本。
      if (!message.isError) {
        const round = rounds.next().value;
        const response = message.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("");
        if (
          !round ||
          round.toolCallId !== id ||
          typeof request !== "string" ||
          round.response !== response
        )
          throw new Error(`调查记录缺失或回复不一致：${id}`);
        timeline.push({ type: "investigation", request, ...round });
        continue;
      }
    }
    timeline.push(...publicTrajectory([entry]));
  }
  if (pending.size || !rounds.next().done)
    throw new Error("存在未配对的调查记录");
  return timeline;
}

export async function readTrajectory(
  directory: string,
): Promise<readonly TrajectoryEntry[]> {
  const timeline = await readCollaboration(directory);
  return timeline.flatMap<TrajectoryEntry>((entry) =>
    entry.type === "investigation"
      ? [
          ...entry.entries,
          { type: "toolResult", name: "investigate", content: entry.response },
        ]
      : [entry],
  );
}
