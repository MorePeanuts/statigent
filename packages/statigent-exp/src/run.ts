import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  checkThinkingLevel,
  createAnalysisSession,
  createFileTools,
  getSessionUsage,
  sumUsage,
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
import { createCalculateTool } from "./tools/calculate.js";
import { createInvestigationTools } from "./tools/investigation-tools.js";
import { createInvestigateTool } from "./tools/investigate.js";

export type RoleUsage = { analyst: SessionUsage; investigator: SessionUsage };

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
  onRoleUsage?: (usage: RoleUsage, investigations: number) => void;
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
  const tools = createInvestigationTools(environment, toolset);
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
  const controller = createInvestigator(investigator, task, signal);
  let analyst: AgentSession | undefined;
  try {
    signal.throwIfAborted();
    const model = investigator.model;
    if (!model) throw new Error("未选择分析模型");
    if (!options.model && options.thinkingLevel !== undefined)
      checkThinkingLevel(model, options.thinkingLevel);
    options.onModelSelected?.(`${model.provider}/${model.id}`);
    analyst = await createAnalysisSession({
      environment,
      model,
      thinkingLevel: investigator.thinkingLevel,
      tools: [
        ...createFileTools(environment),
        createCalculateTool(),
        createInvestigateTool(controller.investigate, failure),
      ],
      sessionFile: sessions && join(sessions, "analyst.jsonl"),
      systemPrompt: options.analystSystemPrompt ?? analystPrompt,
    });
    return await promptSession(analyst, task, signal);
  } finally {
    try {
      const roles = {
        analyst: analyst ? getSessionUsage(analyst) : sumUsage(),
        investigator: getSessionUsage(investigator),
      };
      options.onSessionUsage?.(sumUsage(roles.analyst, roles.investigator));
      options.onRoleUsage?.(roles, controller.count);
    } finally {
      analyst?.dispose();
      investigator.dispose();
    }
  }
}
