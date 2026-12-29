import {
  contentText,
  type Context,
  type Model,
  type Api,
} from "@earendil-works/pi-ai";
import {
  loadModel,
  type SessionUsage,
  type ThinkingLevel,
} from "agent-runtime";

export interface ModelRequest {
  type: "model";
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  temperature?: number;
  maxRetries?: number;
  maxTokens?: number;
  timeout: number;
}

// 每次使用上游框架重建的完整历史，避免重复追加执行反馈。
function contextFor(
  model: Model<Api>,
  messages: ModelRequest["messages"],
): Context {
  const context: Context = { messages: [] };
  for (const { role, content } of messages) {
    if (typeof content !== "string")
      throw new Error("Python 智能体仅支持文本消息");
    const timestamp = Date.now();
    if (role === "system" && context.messages.length === 0) {
      context.systemPrompt = [context.systemPrompt, content]
        .filter(Boolean)
        .join("\n\n");
    } else if (role === "user" || role === "system") {
      context.messages.push({ role, content, timestamp });
    } else if (role === "assistant") {
      context.messages.push({
        role,
        content: [{ type: "text", text: content }],
        timestamp,
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: "stop",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
    } else throw new Error(`不支持的消息角色：${role}`);
  }
  return context;
}

export async function createModelClient(
  name: string,
  level: ThinkingLevel | undefined,
  usage: SessionUsage,
) {
  const { model, runtime } = await loadModel(name);
  const complete = async (request: ModelRequest, signal: AbortSignal) => {
    const timeoutMs = request.timeout * 1000;
    const reply = await runtime.completeSimple(
      model,
      contextFor(model, request.messages),
      {
        reasoning: level === "off" ? undefined : level,
        // 推理模型可能拒绝 temperature 参数，保留提供商的默认采样设置。
        temperature:
          model.reasoning && level !== "off" ? undefined : request.temperature,
        maxRetries: request.maxRetries,
        maxTokens: request.maxTokens,
        timeoutMs,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      },
    );
    usage.modelCalls++;
    const { input, output, cacheRead, cacheWrite, totalTokens } = reply.usage;
    usage.tokens.input += input;
    usage.tokens.output += output;
    usage.tokens.cacheRead += cacheRead;
    usage.tokens.cacheWrite += cacheWrite;
    usage.tokens.total += totalTokens;
    if (reply.stopReason === "error" || reply.stopReason === "aborted")
      throw new Error(reply.errorMessage || reply.stopReason);
    return {
      text: contentText(reply.content),
      promptTokens: input + cacheRead + cacheWrite,
      completionTokens: output,
      stopReason: reply.stopReason,
    };
  };
  return { complete, contextWindow: model.contextWindow };
}
