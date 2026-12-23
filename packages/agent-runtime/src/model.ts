import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CreateAgentSessionOptions,
  ModelRuntime,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

export type AnalysisModel =
  NonNullable<CreateAgentSessionOptions["model"]> | string;

export const agentDir = fileURLToPath(
  new URL("../../../config/", import.meta.url),
);

export function getDefaultAnalysisModel() {
  const settings = SettingsManager.create(agentDir, agentDir);
  const provider = settings.getDefaultProvider();
  const model = settings.getDefaultModel();
  return provider && model ? `${provider}/${model}` : undefined;
}

export type ThinkingLevel = NonNullable<
  CreateAgentSessionOptions["thinkingLevel"]
>;

export async function loadModel(name: string) {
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

export function checkThinkingLevel(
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
