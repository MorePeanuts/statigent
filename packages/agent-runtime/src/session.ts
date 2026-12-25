import { dirname } from "node:path";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  type ModelRuntime,
  SessionManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { TaskEnvironment } from "environment";
import {
  agentDir,
  checkThinkingLevel,
  loadModel,
  type AnalysisModel,
  type ThinkingLevel,
} from "./model.js";

export interface AnalysisSessionOptions {
  environment: TaskEnvironment;
  model?: AnalysisModel;
  thinkingLevel?: ThinkingLevel;
  systemPrompt: string;
  tools: ToolDefinition[];
  /** 宿主机上的 pi 会话文件路径。省略时仅在内存中维护会话。 */
  sessionFile?: string;
}

/** 只创建会话。调用方负责发送消息、读取用量和释放会话。 */
export async function createAnalysisSession(
  options: AnalysisSessionOptions,
): Promise<AgentSession> {
  const { environment, tools, sessionFile } = options;
  const { cwd, hostWorkspaceDir } = environment;
  const resourceLoader = new DefaultResourceLoader({
    cwd: hostWorkspaceDir,
    agentDir,
    // 评测工作区可能位于仓库内，避免将上层目录的开发约定注入任务。
    noContextFiles: true,
    systemPromptOverride: () => options.systemPrompt,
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
    sessionManager:
      sessionFile === undefined
        ? SessionManager.inMemory(hostWorkspaceDir)
        : SessionManager.open(
            sessionFile,
            dirname(sessionFile),
            hostWorkspaceDir,
          ),
  });
  return session;
}
