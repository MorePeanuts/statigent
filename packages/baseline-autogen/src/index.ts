import { createPythonAgent } from "python-agent-runtime";

export { readTrajectory } from "python-agent-runtime";

export const runAnalysis = createPythonAgent({
  root: new URL("../python/", import.meta.url),
  sessionFile: "conversation.json",
});
