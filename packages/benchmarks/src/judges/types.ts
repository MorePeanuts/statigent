import type { Static, TObject } from "typebox";

export type JudgeInput =
  | string
  | number
  | boolean
  | null
  | readonly JudgeInput[]
  | { readonly [key: string]: JudgeInput };

export interface JudgeImage {
  /** 附件归属及文件名，紧挨图片发送。 */
  label: string;
  mimeType: string;
  data: string;
}

export interface JudgeUsage {
  modelCalls: number;
  durationMs: number;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

/** 每次模型请求的元数据。只有通过判定协议校验的响应计入用量。 */
export type JudgeCall = { timestamp: string; durationMs: number } & (
  | { status: "success"; tokens: JudgeUsage["tokens"] }
  | { status: "error" | "aborted" | "invalid" }
);

export interface JudgeRequest<Schema extends TObject> {
  instructions: string;
  input: JudgeInput;
  images?: readonly JudgeImage[];
  resultSchema: Schema;
}

/** 每次调用由 benchmark 声明结果结构，客户端校验返回值。 */
export type JudgeClient = <Schema extends TObject>(
  request: JudgeRequest<Schema>,
) => Promise<Static<Schema>>;
