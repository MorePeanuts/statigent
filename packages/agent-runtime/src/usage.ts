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
