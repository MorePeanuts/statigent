import { join } from "node:path";
import { readSessionTrajectory } from "agent-runtime";

export function sessionPath(directory: string) {
  return join(directory, "session.jsonl");
}

export async function readTrajectory(directory: string) {
  return readSessionTrajectory(sessionPath(directory));
}
