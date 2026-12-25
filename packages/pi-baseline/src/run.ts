import { join, resolve } from "node:path";
import {
  checkThinkingLevel,
  createAnalysisSession,
  createAnalysisTools,
  getSessionUsage,
  type AnalysisModel,
  type SessionUsage,
  type ThinkingLevel,
  type Toolset,
} from "agent-runtime";
import { createLocalEnvironment, type TaskEnvironment } from "environment";
import { defaultSystemPrompt } from "./prompt.js";
import { sessionPath } from "./trajectory.js";

interface AnalysisOptions {
  toolset?: Toolset;
  thinkingLevel?: ThinkingLevel;
  model?: AnalysisModel;
  onModelSelected?: (model: string) => void;
  onSessionUsage?: (usage: SessionUsage) => void;
  systemPrompt?: string;
  /** 在指定的宿主机目录保存会话。省略时沿用环境提供的记录位置。 */
  runDirectory?: string;
  environment?: TaskEnvironment;
}

export async function runAnalysis(
  task: string,
  options: AnalysisOptions = {},
): Promise<string> {
  const environment =
    options.environment ??
    (await createLocalEnvironment({
      directory:
        options.runDirectory === undefined
          ? undefined
          : join(options.runDirectory, "workspace"),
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
  const toolset = options.toolset ?? "general";
  const session = await createAnalysisSession({
    environment,
    model: options.model,
    thinkingLevel: options.thinkingLevel,
    tools: createAnalysisTools(environment, toolset),
    systemPrompt: options.systemPrompt ?? defaultSystemPrompt(toolset),
    sessionFile: sessionPath(
      options.runDirectory === undefined
        ? environment.hostWorkspaceDir
        : resolve(options.runDirectory),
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
    if (!options.model && session.model && options.thinkingLevel !== undefined)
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
      options.onSessionUsage?.(getSessionUsage(session));
    } finally {
      session.dispose();
    }
  }
}
