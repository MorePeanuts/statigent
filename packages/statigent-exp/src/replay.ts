import { join } from "node:path";
import { convertToLlm } from "@earendil-works/pi-coding-agent";
import {
  checkThinkingLevel,
  loadModel,
  readSessionEntries,
  type ThinkingLevel,
} from "agent-runtime";
import { Check } from "typebox/value";
import { analystPrompt } from "./prompts/analyst.js";
import { calculate, createCalculateTool } from "./tools/calculate.js";

export interface ReplayOptions {
  directory: string;
  /** 从 1 开始计数，仅统计成功调查。 */
  investigation: number;
  /** 还原该轮之后紧随的 read 结果条数，不能拆开同一批工具调用。 */
  reads?: number;
  model: string;
  thinkingLevel: ThinkingLevel;
  calculator: boolean;
  systemPrompt?: string;
  maxCalls?: number;
  signal?: AbortSignal;
}

async function evidence({
  directory,
  investigation,
  reads = 0,
  calculator,
  systemPrompt,
}: ReplayOptions) {
  if (
    !Number.isSafeInteger(investigation) ||
    investigation < 1 ||
    !Number.isSafeInteger(reads) ||
    reads < 0
  )
    throw new Error("无效回放位置");
  const entries = await readSessionEntries(
    join(directory, "sessions", "analyst.jsonl"),
  );
  const messages: ReturnType<typeof convertToLlm> = [];
  const pending = new Set<string>();
  let round = 0,
    read = 0;
  for (const entry of entries) {
    if (entry.type === "compaction")
      throw new Error("暂不支持包含上下文压缩的回放");
    if (entry.type !== "message") continue;
    const [msg] = convertToLlm([entry.message]);
    if (!msg) throw new Error("无法还原历史消息");
    if (msg.role === "system") {
      if (messages.length) throw new Error("暂不支持回放中途更换提示词或工具");
      // 用统一的实验提示词和工具列表替换历史声明，保留原任务的工作目录语义。
      const tools =
        msg.toolsAdded?.filter(
          (t) => t.name === "read" || t.name === "investigate",
        ) ?? [];
      if (tools.length !== 2) throw new Error("缺少 Analyst 工具声明");
      if (calculator) {
        const { name, description, parameters } = createCalculateTool();
        tools.push({ name, description, parameters });
      }
      messages.push({
        role: "system",
        content: systemPrompt ?? analystPrompt,
        sections: { cwd: msg.sections?.cwd ?? null },
        toolsAdded: tools,
        timestamp: msg.timestamp,
      });
      continue;
    }
    messages.push(msg);
    if (msg.role === "assistant") {
      if (pending.size) throw new Error("历史工具调用缺少结果");
      for (const block of msg.content)
        if (block.type === "toolCall") pending.add(block.id);
    }
    if (msg.role !== "toolResult") continue;
    if (!pending.delete(msg.toolCallId))
      throw new Error("历史工具结果无法配对");
    if (round === investigation) {
      if (msg.toolName !== "read")
        throw new Error("指定位置没有连续的 read 结果");
      read++;
    } else if (msg.toolName === "investigate" && !msg.isError) round++;
    if (round === investigation && read === reads) {
      if (pending.size) throw new Error("不能拆开同一批工具调用");
      if (messages[0]?.role !== "system") throw new Error("缺少历史系统消息");
      return messages;
    }
  }
  throw new Error("指定的决策点不存在");
}

// 仅在冻结的 Analyst 前缀上继续推理。绝不读取最终工作区、评分或之后的调查回报。
export async function replayAnalyst(options: ReplayOptions) {
  const limit = options.maxCalls ?? 5;
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("maxCalls 必须为正整数");
  const messages = await evidence(options);
  const { runtime, model } = await loadModel(options.model);
  const reasoning = checkThinkingLevel(model, options.thinkingLevel);
  const prefixLength = messages.length;
  const started = Date.now();
  const result = (stop: "answer" | "request" | "limit") => ({
    stop,
    prefixLength,
    durationMs: Date.now() - started,
    events: messages.slice(prefixLength),
  });
  for (let turn = 0; turn < limit; turn++) {
    options.signal?.throwIfAborted();
    const reply = await runtime.completeSimple(
      model,
      { messages },
      {
        reasoning: reasoning === "off" ? undefined : reasoning,
        signal: options.signal,
      },
    );
    if (
      reply.stopReason === "error" ||
      reply.stopReason === "aborted" ||
      reply.stopReason === "length"
    )
      throw new Error(reply.errorMessage || reply.stopReason);
    messages.push(reply);
    const calls = reply.content.filter((b) => b.type === "toolCall");
    if (!calls.length) return result("answer");
    // 记录所有新请求，不向任何读写工具或 Investigator 分发。
    if (calls.some((c) => c.name !== "calculate") || !options.calculator)
      return result("request");
    for (const call of calls) {
      let text: string,
        isError = false;
      try {
        if (
          typeof call.arguments.expression !== "string" ||
          !Check(createCalculateTool().parameters, call.arguments)
        )
          throw new Error("Invalid calculate arguments");
        text = calculate(call.arguments.expression);
      } catch (error) {
        text = error instanceof Error ? error.message : String(error);
        isError = true;
      }
      messages.push({
        role: "toolResult",
        toolName: call.name,
        toolCallId: call.id,
        content: [{ type: "text", text }],
        isError,
        timestamp: Date.now(),
      });
    }
  }
  return result("limit");
}
