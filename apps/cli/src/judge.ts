import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelJudge } from "benchmarks";
import { Check } from "typebox/value";

const configDir = fileURLToPath(new URL("../../../config/", import.meta.url));

export async function createModelJudge(name: string): Promise<ModelJudge> {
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
  return async ({ instructions, input, resultSchema }) => {
    const verdict = {
      name: "submit_verdict",
      description:
        "Submit the final assessment according to the requested schema.",
      parameters: resultSchema,
    };
    let systemPrompt =
      instructions +
      "\nCall submit_verdict exactly once with the requested fields.";
    const content = JSON.stringify(input);
    for (let attempt = 0; ; attempt++) {
      const reply = await runtime.completeSimple(
        model,
        {
          systemPrompt,
          messages: [{ role: "user", content, timestamp: Date.now() }],
          tools: [verdict],
        },
        { reasoning: "low" },
      );
      if (reply.stopReason === "error" || reply.stopReason === "aborted")
        throw new Error(reply.errorMessage || reply.stopReason);
      const calls = reply.content.filter((block) => block.type === "toolCall");
      if (
        calls.length === 1 &&
        calls[0].name === verdict.name &&
        !calls[0].argumentsError &&
        Check(resultSchema, calls[0].arguments)
      )
        return calls[0].arguments;
      if (attempt === 1)
        throw new Error("裁判未按约定的结构提交一次有效的 submit_verdict");
      systemPrompt +=
        "\nThe previous response did not follow the tool protocol. Submit exactly one valid tool call.";
    }
  };
}
