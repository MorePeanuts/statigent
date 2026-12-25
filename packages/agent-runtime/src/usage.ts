import type {
  AgentSession,
  SessionStats,
} from "@earendil-works/pi-coding-agent";

export interface SessionUsage {
  modelCalls: number;
  toolCalls: number;
  tokens: SessionStats["tokens"];
}

export function getSessionUsage(session: AgentSession): SessionUsage {
  const { assistantMessages, toolCalls, tokens } = session.getSessionStats();
  return { modelCalls: assistantMessages, toolCalls, tokens };
}

// 始终返回新对象，避免汇总时改写各会话的原始统计。
export function sumUsage(...sessions: SessionUsage[]): SessionUsage {
  const total: SessionUsage = {
    modelCalls: 0,
    toolCalls: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const usage of sessions) {
    total.modelCalls += usage.modelCalls;
    total.toolCalls += usage.toolCalls;
    for (const key of Object.keys(
      total.tokens,
    ) as (keyof SessionUsage["tokens"])[])
      total.tokens[key] += usage.tokens[key];
  }
  return total;
}
