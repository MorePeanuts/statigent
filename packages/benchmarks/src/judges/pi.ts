import type {
  AssistantMessage,
  Context,
  TextContent,
  ImageContent,
} from "@earendil-works/pi-ai";
import { Check } from "typebox/value";
import type { JudgeClient } from "./types.js";

export function createPiJudgeClient(
  complete: (
    context: Context,
    options: { reasoning: "low" },
  ) => Promise<AssistantMessage>,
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
      const reply = await complete(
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
