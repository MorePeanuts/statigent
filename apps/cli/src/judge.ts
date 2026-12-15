import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createPiJudgeClient, type JudgeClient } from "benchmarks";

const configDir = fileURLToPath(new URL("../../../config/", import.meta.url));

export async function createModelJudge(
  name: string,
  vision = false,
): Promise<JudgeClient> {
  const runtime = await ModelRuntime.create({
    authPath: join(configDir, "auth.json"),
    modelsPath: join(configDir, "models.json"),
  });
  const separator = name.indexOf("/");
  const model = runtime.getModel(
    name.slice(0, separator),
    name.slice(separator + 1),
  );
  if (!model) throw new Error(`未找到裁判模型：${name}`);
  if (vision && !model.input.includes("image"))
    throw new Error(
      `裁判模型 ${name} 不支持图片，请通过 --judge-model 指定支持视觉输入的模型`,
    );
  return createPiJudgeClient((context, options) =>
    runtime.completeSimple(model, context, options),
  );
}
