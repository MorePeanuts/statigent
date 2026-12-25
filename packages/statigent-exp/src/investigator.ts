import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { promptSession } from "./session.js";

export function createInvestigator(
  session: AgentSession,
  task: string,
  signal: AbortSignal,
) {
  let first = true;
  let busy = false;

  return async function investigate(request: string, toolSignal?: AbortSignal) {
    if (busy) throw new Error("调查会话正在执行另一项请求");
    busy = true;
    try {
      const prompt = first
        ? `<original_task>\n${task}\n</original_task>\n\n<investigation_request>\n${request}\n</investigation_request>`
        : request;
      const reply = await promptSession(
        session,
        prompt,
        toolSignal ? AbortSignal.any([signal, toolSignal]) : signal,
      );
      if (!reply) throw new Error("调查会话没有返回文本结果");
      first = false;
      return reply;
    } finally {
      busy = false;
    }
  };
}
