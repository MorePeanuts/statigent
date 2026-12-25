import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { getSessionUsage, type SessionUsage } from "agent-runtime";
import { promptSession } from "./session.js";

export const investigationStart = "statigent.investigation.start";
export const investigationEnd = "statigent.investigation.end";

function usageSince(session: AgentSession, before: SessionUsage) {
  const usage = getSessionUsage(session);
  usage.modelCalls -= before.modelCalls;
  usage.toolCalls -= before.toolCalls;
  for (const key of Object.keys(
    usage.tokens,
  ) as (keyof SessionUsage["tokens"])[])
    usage.tokens[key] -= before.tokens[key];
  return usage;
}

export function createInvestigator(
  session: AgentSession,
  task: string,
  signal: AbortSignal,
) {
  let count = 0;
  let busy = false;
  const manager = session.sessionManager;

  async function investigate(
    toolCallId: string,
    request: string,
    toolSignal?: AbortSignal,
  ) {
    if (busy) throw new Error("调查会话正在执行另一项请求");
    const before = getSessionUsage(session);
    const marker = { toolCallId, index: ++count };
    // 自定义条目只用于跨会话回放，不会作为消息发送给模型。
    manager.appendCustomEntry(investigationStart, marker);
    busy = true;
    let status = "failed";
    try {
      const prompt =
        count === 1
          ? `<original_task>\n${task}\n</original_task>\n\n<investigation_request>\n${request}\n</investigation_request>`
          : request;
      const reply = await promptSession(
        session,
        prompt,
        toolSignal ? AbortSignal.any([signal, toolSignal]) : signal,
      );
      if (!reply) throw new Error("调查会话没有返回文本结果");
      status = "completed";
      return reply;
    } finally {
      busy = false;
      manager.appendCustomEntry(investigationEnd, {
        ...marker,
        status,
        usage: usageSince(session, before),
      });
    }
  }
  return {
    investigate,
    get count() {
      return count;
    },
  };
}
