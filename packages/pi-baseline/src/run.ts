import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type SessionStats,
} from "@earendil-works/pi-coding-agent";
import { defaultSystemPrompt } from "./prompt.js";
import { createLocalEnvironment, type TaskEnvironment } from "environment";
import { createNotebookTools } from "./tools/notebook.js";
import { createGeneralTools } from "./tools/general.js";

const agentDir = fileURLToPath(new URL("../../../config/", import.meta.url));

export function getDefaultAnalysisModel() {
  const settings = SettingsManager.create(agentDir, agentDir);
  const provider = settings.getDefaultProvider();
  const model = settings.getDefaultModel();
  return provider && model ? `${provider}/${model}` : undefined;
}

export const toolsets = ["general", "notebook"] as const;
export type Toolset = (typeof toolsets)[number];

export interface SessionUsage {
  modelCalls: number;
  toolCalls: number;
  tokens: SessionStats["tokens"];
}

interface AnalysisOptions {
  toolset?: Toolset;
  model?: CreateAgentSessionOptions["model"] | string;
  onModelSelected?: (model: string) => void;
  onSessionUsage?: (usage: SessionUsage) => void;
  systemPrompt?: string;
  environment?: TaskEnvironment;
}

export async function runAnalysis(
  task: string,
  options: AnalysisOptions = {},
): Promise<string> {
  const environment =
    options.environment ??
    (await createLocalEnvironment({
      notebook: options.toolset === "notebook",
    }));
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
  const { cwd, hostWorkspaceDir } = environment;
  const toolset = options.toolset ?? "general";
  const tools =
    toolset === "notebook"
      ? createNotebookTools(environment)
      : createGeneralTools(environment);
  const resourceLoader = new DefaultResourceLoader({
    cwd: hostWorkspaceDir,
    agentDir,
    // 评测工作区可能位于仓库内，避免将上层目录的开发约定注入任务。
    noContextFiles: true,
    systemPromptOverride: () =>
      options.systemPrompt ?? defaultSystemPrompt(toolset),
  });
  await resourceLoader.reload();

  let model = options.model;
  let modelRuntime: ModelRuntime | undefined;
  if (typeof model === "string") {
    modelRuntime = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: join(agentDir, "models.json"),
    });
    const separator = model.indexOf("/");
    const resolved = modelRuntime.getModel(
      model.slice(0, separator),
      model.slice(separator + 1),
    );
    if (!resolved) throw new Error(`未找到模型：${model}`);
    model = resolved;
  }
  const { session } = await createAgentSession({
    cwd,
    tools: tools.map((tool) => tool.name),
    customTools: tools,
    agentDir,
    model,
    modelRuntime,
    resourceLoader,
    sessionManager: SessionManager.open(
      join(hostWorkspaceDir, "session.jsonl"),
      hostWorkspaceDir,
      hostWorkspaceDir,
    ),
  });
  try {
    if (session.model)
      options.onModelSelected?.(
        `${session.model.provider}/${session.model.id}`,
      );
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
    try {
      if (options.onSessionUsage) {
        const { assistantMessages, toolCalls, tokens } =
          session.getSessionStats();
        options.onSessionUsage({
          modelCalls: assistantMessages,
          toolCalls,
          tokens,
        });
      }
    } finally {
      session.dispose();
    }
  }
}
