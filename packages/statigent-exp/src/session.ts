import type { AgentSession, FileEntry } from "@earendil-works/pi-coding-agent";

// 只读取本次 prompt 产生的最终回复，避免多次调查时误取上轮结果。
export async function promptSession(
  session: AgentSession,
  text: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const manager = session.sessionManager;
  const start = manager.getEntryCount();
  const abort = () => {
    void session.abort();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    await session.prompt(text, {
      expandPromptTemplates: false,
      // pi 在校验模型配置后才进入可中止的运行状态。
      preflightResult: () => {
        if (signal.aborted) abort();
      },
    });
  } finally {
    signal.removeEventListener("abort", abort);
    signal.throwIfAborted();
  }
  return finalReply(manager.getEntries(), start).text;
}

// 回放与实际交付使用同一条回复及同样的文本拼接规则。
export function finalReply(entries: readonly FileEntry[], start = 0) {
  for (let i = entries.length - 1; i >= start; i--) {
    const entry = entries[i];
    if (entry.type !== "message" || entry.message.role !== "assistant")
      continue;
    const message = entry.message;
    if (message.stopReason !== "stop")
      throw new Error(
        message.errorMessage || `会话未正常结束（${message.stopReason}）`,
      );
    const text = message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("")
      .trim();
    return { index: i, text };
  }
  throw new Error("本轮会话没有返回助手消息");
}
