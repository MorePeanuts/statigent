import { fileURLToPath } from "node:url";
import {
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { defaultSystemPrompt } from "./prompt.js";
import { createLocalEnvironment, type TaskEnvironment } from "environment";
import { createEnvironmentTools } from "./tools.js";

const agentDir = fileURLToPath(new URL("../../../config/", import.meta.url));

interface AnalysisOptions {
  model?: CreateAgentSessionOptions["model"];
  systemPrompt?: string;
  environment?: TaskEnvironment;
}

export async function runAnalysis(
  task: string,
  options: AnalysisOptions = {},
): Promise<string> {
  const environment = options.environment ?? (await createLocalEnvironment());
  try {
    return await runInEnvironment(task, options, environment);
  } finally {
    if (!options.environment) await environment.dispose();
  }
}

async function runInEnvironment(
  task: string,
  options: AnalysisOptions,
  environment: TaskEnvironment,
) {
  const cwd = environment.cwd;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    systemPromptOverride: () => options.systemPrompt ?? defaultSystemPrompt,
  });
  await resourceLoader.reload();

  const tools = createEnvironmentTools(environment);
  const { session } = await createAgentSession({
    cwd,
    tools: tools.map((tool) => tool.name),
    customTools: tools,
    agentDir,
    model: options.model,
    resourceLoader,
    sessionManager: SessionManager.inMemory(cwd),
  });
  try {
    await session.prompt(task);
    const last = session.messages.at(-1);
    if (
      last?.role === "assistant" &&
      (last.stopReason === "error" || last.stopReason === "aborted")
    ) {
      throw new Error(last.errorMessage || last.stopReason);
    }
    const reply = session.getLastAssistantText();
    if (!reply) throw new Error("模型没有返回文本回复");
    return reply;
  } finally {
    session.dispose();
  }
}
