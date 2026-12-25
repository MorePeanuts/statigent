import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export function createInvestigateTool(
  investigate: (
    toolCallId: string,
    request: string,
    signal?: AbortSignal,
  ) => Promise<string>,
  failure: AbortController,
) {
  return defineTool({
    name: "investigate",
    label: "Investigate data",
    description:
      "Ask the persistent investigator to inspect data, run calculations, or produce artifacts in the shared workspace. Returns findings and references to any files.",
    parameters: Type.Object({
      request: Type.String({
        minLength: 1,
        description:
          "A focused analysis question with any relevant scope, constraints, and required outputs.",
      }),
    }),
    executionMode: "sequential",
    async execute(toolCallId, { request }, signal) {
      try {
        const text = await investigate(toolCallId, request, signal);
        return { content: [{ type: "text" as const, text }], details: {} };
      } catch (error) {
        // pi 通常会把工具异常交回模型。调查会话故障必须终止外层循环。
        failure.abort(error);
        throw error;
      }
    },
  });
}
