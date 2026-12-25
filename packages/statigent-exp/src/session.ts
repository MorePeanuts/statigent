import type { AgentSession } from "@earendil-works/pi-coding-agent";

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
  const entries = manager.getEntries();
  for (let i = entries.length - 1; i >= start; i--) {
    const entry = entries[i];
    if (entry.type !== "message" || entry.message.role !== "assistant")
      continue;
    const message = entry.message;
    if (message.stopReason !== "stop")
      throw new Error(
        message.errorMessage || `会话未正常结束（${message.stopReason}）`,
      );
    return message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("")
      .trim();
  }
  throw new Error("本轮会话没有返回助手消息");
}
