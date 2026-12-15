import type { JudgeClient } from "./judges/types.js";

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

/** 按发生顺序记录智能体公开的回复和工具交互。 */
export type TrajectoryEntry =
  | { type: "assistant"; text: string }
  | { type: "toolCall"; name: string; arguments: unknown }
  | { type: "toolResult"; name: string; content: string };

export interface Submission {
  answer: string;
  /** 本次作答产物所在的宿主机目录。纯文本提交可省略。 */
  workspaceDir?: string;
  /** 按需读取本次尝试中可见的分析过程。 */
  readTrajectory?: () => Promise<readonly TrajectoryEntry[]>;
}

/** 运行器为本次评分提供的裁判和断点。 */
export interface GradingContext {
  judge?: JudgeClient;
  /** 由评分器决定保存内容，运行器负责随本次尝试持久化。 */
  checkpoint?: {
    previous: Readonly<Record<string, unknown>>;
    save(key: string, value: unknown): Promise<void>;
  };
}

export type TaskResult<Grade> =
  | { taskId: string; status: "graded"; grade: Grade }
  | { taskId: string; status: "failed"; stage: "run" | "grade"; error: string };

export interface Benchmark<Reference, Grade, Summary> {
  id: string;
  loadTasks(): Promise<readonly BenchmarkTask<Reference>[]>;
  grade(
    task: BenchmarkTask<Reference>,
    submission: Submission,
    context?: GradingContext,
  ): Promise<Grade>;
  /** 每个选中任务对应一条终态记录，包括运行或评分失败的任务。 */
  summarize(results: readonly TaskResult<Grade>[]): Summary;
}
