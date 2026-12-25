import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  checkThinkingLevel,
  createAnalysisSession,
  createAnalysisTools,
  createFileTools,
  getSessionUsage,
  type AnalysisModel,
  type SessionUsage,
  type ThinkingLevel,
  type Toolset,
} from "agent-runtime";
import { createLocalEnvironment, type TaskEnvironment } from "environment";
import { createInvestigator } from "./investigator.js";
import { analystPrompt } from "./prompts/analyst.js";
import { investigatorPrompt } from "./prompts/investigator.js";
import { promptSession } from "./session.js";
import { createInvestigateTool } from "./tools/investigate.js";

export interface AnalysisOptions {
  environment?: TaskEnvironment;
  toolset?: Toolset;
  model?: AnalysisModel;
  thinkingLevel?: ThinkingLevel;
  analystSystemPrompt?: string;
  investigatorSystemPrompt?: string;
  /** 本次运行在宿主机上的记录目录。省略时仅保留内存会话。 */
  runDirectory?: string;
  signal?: AbortSignal;
  onModelSelected?: (model: string) => void;
  onSessionUsage?: (usage: SessionUsage) => void;
}

export async function runAnalysis(
  task: string,
  options: AnalysisOptions = {},
): Promise<string> {
  options.signal?.throwIfAborted();
  const directory =
    options.runDirectory === undefined
      ? undefined
      : resolve(options.runDirectory);
  const environment =
    options.environment ??
    (await createLocalEnvironment({
      directory: directory && join(directory, "workspace"),
      notebook: options.toolset === "notebook",
    }));
  try {
    return await runInEnvironment(task, options, environment, directory);
  } finally {
    if (!options.environment) await environment.dispose();
  }
}

async function runInEnvironment(
  task: string,
  options: AnalysisOptions,
  environment: TaskEnvironment,
  directory?: string,
) {
  const toolset = options.toolset ?? "general";
  const tools = createAnalysisTools(environment, toolset);
  let sessions: string | undefined;
  if (directory) {
    // SessionManager.open 会续接已有记录，禁止新任务复用旧会话。
    sessions = join(directory, "sessions");
    await mkdir(directory, { recursive: true });
    await mkdir(sessions);
  }
  const failure = new AbortController();
  const signals = [failure.signal];
  if (options.signal) signals.push(options.signal);
  if (toolset === "notebook" && environment.notebook)
    signals.push(environment.notebook.failure);
  const signal = AbortSignal.any(signals);
  signal.throwIfAborted();

  const investigator = await createAnalysisSession({
    environment,
    tools,
    model: options.model,
    thinkingLevel: options.thinkingLevel,
    sessionFile: sessions && join(sessions, "investigator.jsonl"),
    systemPrompt:
      options.investigatorSystemPrompt ?? investigatorPrompt(toolset),
  });
  let analyst: AgentSession | undefined;
  try {
    signal.throwIfAborted();
    const model = investigator.model;
    if (!model) throw new Error("未选择分析模型");
    if (!options.model && options.thinkingLevel !== undefined)
      checkThinkingLevel(model, options.thinkingLevel);
    options.onModelSelected?.(`${model.provider}/${model.id}`);
    const investigate = createInvestigator(investigator, task, signal);
    analyst = await createAnalysisSession({
      environment,
      model,
      thinkingLevel: investigator.thinkingLevel,
      tools: [
        ...createFileTools(environment),
        createInvestigateTool(investigate, failure),
      ],
      sessionFile: sessions && join(sessions, "analyst.jsonl"),
      systemPrompt: options.analystSystemPrompt ?? analystPrompt,
    });
    return await promptSession(analyst, task, signal);
  } finally {
    try {
      options.onSessionUsage?.(totalUsage(investigator, analyst));
    } finally {
      analyst?.dispose();
      investigator.dispose();
    }
  }
}

function totalUsage(
  investigator: AgentSession,
  analyst?: AgentSession,
): SessionUsage {
  const total = getSessionUsage(investigator);
  if (!analyst) return total;
  const usage = getSessionUsage(analyst);
  total.modelCalls += usage.modelCalls;
  total.toolCalls += usage.toolCalls;
  for (const key of Object.keys(
    total.tokens,
  ) as (keyof SessionUsage["tokens"])[])
    total.tokens[key] += usage.tokens[key];
  return total;
}
