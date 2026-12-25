import type {
  AssistantMessage,
  Context,
  TextContent,
  ImageContent,
} from "@earendil-works/pi-ai";
import { Check } from "typebox/value";
import type { JudgeCall, JudgeClient } from "./types.js";

export function createPiJudgeClient(
  complete: (
    context: Context,
    options: { reasoning: "low" },
  ) => Promise<AssistantMessage>,
  onCall?: (call: JudgeCall) => void | Promise<void>,
): JudgeClient {
  return async ({ instructions, input, images, resultSchema }) => {
    const verdict = {
      name: "submit_verdict",
      description:
        "Submit the final assessment according to the requested schema.",
      parameters: resultSchema,
    };
    let systemPrompt =
      instructions +
      "\nCall submit_verdict exactly once with the requested fields.";
    const text = JSON.stringify(input);
    const content: string | (TextContent | ImageContent)[] = images?.length
      ? [
          { type: "text", text },
          ...images.flatMap(
            ({ label, mimeType, data }): (TextContent | ImageContent)[] => [
              { type: "text", text: label },
              { type: "image", mimeType, data },
            ],
          ),
        ]
      : text;
    for (let attempt = 0; ; attempt++) {
      const start = Date.now();
      const timestamp = new Date(start).toISOString();
      let reply: AssistantMessage;
      try {
        reply = await complete(
          {
            systemPrompt,
            messages: [{ role: "user", content, timestamp: start }],
            tools: [verdict],
          },
          { reasoning: "low" },
        );
      } catch (error) {
        await onCall?.({
          timestamp,
          durationMs: Date.now() - start,
          status: "error",
        });
        throw error;
      }
      const timing = { timestamp, durationMs: Date.now() - start };
      if (reply.stopReason === "error" || reply.stopReason === "aborted") {
        await onCall?.({ ...timing, status: reply.stopReason });
        throw new Error(reply.errorMessage || reply.stopReason);
      }
      const calls = reply.content.filter((block) => block.type === "toolCall");
      if (
        calls.length === 1 &&
        calls[0].name === verdict.name &&
        !calls[0].argumentsError &&
        Check(resultSchema, calls[0].arguments)
      ) {
        const { input, output, cacheRead, cacheWrite, totalTokens } =
          reply.usage;
        await onCall?.({
          ...timing,
          status: "success",
          tokens: { input, output, cacheRead, cacheWrite, total: totalTokens },
        });
        return calls[0].arguments;
      }
      await onCall?.({ ...timing, status: "invalid" });
      if (attempt === 1)
        throw new Error("裁判未按约定的结构提交一次有效的 submit_verdict");
      systemPrompt +=
        "\nThe previous response did not follow the tool protocol. Submit exactly one valid tool call.";
    }
  };
}
