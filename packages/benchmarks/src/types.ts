import type { Static, TObject } from "typebox";

export interface TaskInput {
  prompt: string;
  files: readonly {
    /** 运行器读取的数据源路径。 */
    sourcePath: string;
    /** agent 工作区内的相对路径。 */
    workspacePath: string;
  }[];
}

export interface BenchmarkTask<Reference> {
  id: string;
  input: TaskInput;
  /** 供评分端使用的参考数据。 */
  reference: Reference;
}

export type JudgeInput =
  | string
  | number
  | boolean
  | null
  | readonly JudgeInput[]
  | { readonly [key: string]: JudgeInput };

export interface JudgeRequest<Schema extends TObject> {
  instructions: string;
  input: JudgeInput;
  resultSchema: Schema;
}

/** 每次调用由 benchmark 声明结果结构；实现负责校验返回值。 */
export type ModelJudge = <Schema extends TObject>(
  request: JudgeRequest<Schema>,
) => Promise<Static<Schema>>;

export interface Submission {
  answer: string;
  /** 本次作答产物所在的宿主机目录。纯文本提交可省略。 */
  workspaceDir?: string;
}

export type TaskResult<Grade> =
  | { taskId: string; status: "graded"; grade: Grade }
  | { taskId: string; status: "failed"; stage: "run" | "grade"; error: string };

export interface Benchmark<Reference, Grade, Summary> {
  id: string;
  loadTasks(): Promise<readonly BenchmarkTask<Reference>[]>;
  grade(task: BenchmarkTask<Reference>, submission: Submission): Promise<Grade>;
  /** 每个选中任务对应一条终态记录，包括运行或评分失败的任务。 */
  summarize(results: readonly TaskResult<Grade>[]): Summary;
}
