import { fileURLToPath } from "node:url";
import {
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { defaultSystemPrompt } from "./prompt.js";

const agentDir = fileURLToPath(new URL("../../../config/", import.meta.url));

export async function runAnalysis(
  task: string,
  options: { model?: CreateAgentSessionOptions["model"]; systemPrompt?: string } = {},
): Promise<string> {
  const resourceLoader = new DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir,
    systemPromptOverride: () => options.systemPrompt ?? defaultSystemPrompt,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    agentDir,
    model: options.model,
    resourceLoader,
    sessionManager: SessionManager.inMemory(),
  });
  try {
    await session.prompt(task);
    const last = session.messages.at(-1);
    if (last?.role === "assistant" && (last.stopReason === "error" || last.stopReason === "aborted")) {
      throw new Error(last.errorMessage || last.stopReason);
    }
    const reply = session.getLastAssistantText();
    if (!reply) throw new Error("模型没有返回文本回复");
    return reply;
  } finally {
    session.dispose();
  }
}
