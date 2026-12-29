import type { SessionUsage, ThinkingLevel, Toolset } from "agent-runtime";
import type { TrajectoryEntry } from "benchmarks";
import type { TaskEnvironment } from "environment";
import * as autogen from "baseline-autogen";
import * as dataInterpreter from "baseline-data-interpreter";
import * as datawise from "baseline-datawiseagent";
import * as baseline from "pi-baseline";
import * as statigent from "statigent-exp";

interface Agent {
  requiredToolset?: Toolset;
  trajectoryVersion: number;
  runAnalysis(
    task: string,
    options: {
      environment: TaskEnvironment;
      benchmark: string;
      runDirectory: string;
      model: string;
      thinkingLevel?: ThinkingLevel;
      toolset: Toolset;
      onModelSelected(model: string): void;
      onSessionUsage(usage: SessionUsage): void;
      onRoleUsage(
        roles: Record<string, SessionUsage>,
        investigations: number,
      ): void;
    },
  ): Promise<string>;
  readTrajectory(directory: string): Promise<readonly TrajectoryEntry[]>;
}

export const agents = new Map<string, Agent>([
  ["pi-baseline", { ...baseline, trajectoryVersion: 1 }],
  [
    "autogen",
    { ...autogen, requiredToolset: "notebook", trajectoryVersion: 1 },
  ],
  [
    "data-interpreter",
    { ...dataInterpreter, requiredToolset: "notebook", trajectoryVersion: 1 },
  ],
  [
    "datawiseagent",
    { ...datawise, requiredToolset: "notebook", trajectoryVersion: 1 },
  ],
  ["statigent-exp", { ...statigent, trajectoryVersion: 1 }],
]);

export function getAgent(name: string) {
  const agent = agents.get(name);
  if (!agent) throw new Error(`未知智能体：${name}`);
  return agent;
}
