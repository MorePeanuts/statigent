import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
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
import { sessionPath } from "./trajectory.js";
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

export type ThinkingLevel = NonNullable<
  CreateAgentSessionOptions["thinkingLevel"]
>;

async function loadModel(name: string) {
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
  });
  const separator = name.indexOf("/");
  const model = runtime.getModel(
    name.slice(0, separator),
    name.slice(separator + 1),
  );
  if (!model) throw new Error(`未找到模型：${name}`);
  return { model, runtime };
}

function checkThinkingLevel(
  model: NonNullable<CreateAgentSessionOptions["model"]>,
  level: string,
): ThinkingLevel {
  const levels = getSupportedThinkingLevels(model);
  const supported = levels.find((candidate) => candidate === level);
  if (!supported)
    throw new Error(
      `${model.provider}/${model.id} 不支持推理等级 ${level}，可选等级：${levels.join(", ")}`,
    );
  return supported;
}

export async function resolveThinkingLevel(
  name: string,
  requested?: string,
): Promise<ThinkingLevel> {
  const { model } = await loadModel(name);
  if (requested !== undefined) return checkThinkingLevel(model, requested);
  const settings = SettingsManager.create(agentDir, agentDir);
  const level =
    settings.getModelThinkingLevel(model.provider, model.id) ??
    settings.getDefaultThinkingLevel() ??
    "medium";
  return clampThinkingLevel(model, level);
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
  thinkingLevel?: ThinkingLevel;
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
    const resolved = await loadModel(model);
    model = resolved.model;
    modelRuntime = resolved.runtime;
  }
  if (model && options.thinkingLevel !== undefined)
    checkThinkingLevel(model, options.thinkingLevel);
  const { session } = await createAgentSession({
    cwd,
    tools: tools.map((tool) => tool.name),
    customTools: tools,
    agentDir,
    model,
    modelRuntime,
    thinkingLevel: options.thinkingLevel,
    resourceLoader,
    sessionManager: SessionManager.open(
      sessionPath(hostWorkspaceDir),
      hostWorkspaceDir,
      hostWorkspaceDir,
    ),
  });
  // pi turns tool exceptions into model-visible results. A failed kernel recovery
  // is terminal for this session and must not start another model turn.
  const failure =
    toolset === "notebook" ? environment.notebook?.failure : undefined;
  const abort = () => {
    void session.abort();
  };
  failure?.addEventListener("abort", abort);
  try {
    failure?.throwIfAborted();
    if (!model && session.model && options.thinkingLevel !== undefined)
      checkThinkingLevel(session.model, options.thinkingLevel);
    if (session.model)
      options.onModelSelected?.(
        `${session.model.provider}/${session.model.id}`,
      );
    try {
      await session.prompt(task);
    } finally {
      failure?.throwIfAborted();
    }
    const last = session.messages.at(-1);
    if (
      last?.role === "assistant" &&
      (last.stopReason === "error" || last.stopReason === "aborted")
    ) {
      throw new Error(last.errorMessage || last.stopReason);
    }
    const reply = session.getLastAssistantText();
    if (reply) return reply;
    // 文件交付任务正常结束时可以没有文本，由评分器检查实际产物。
    if (last?.role === "assistant" && last.stopReason === "stop") return "";
    throw new Error("会话未正常结束且没有返回文本回复");
  } finally {
    failure?.removeEventListener("abort", abort);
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
