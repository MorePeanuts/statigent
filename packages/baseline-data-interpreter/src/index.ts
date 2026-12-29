import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createPythonAgent } from "python-agent-runtime";

export { readTrajectory } from "python-agent-runtime";

export const runAnalysis = createPythonAgent({
  root: new URL("../python/", import.meta.url),
  sessionFile: "plan.json",
  async prepare(home, model) {
    // MetaGPT 导入时就读取配置，实际模型请求统一由 pi 处理。
    await mkdir(join(home, "config"));
    await writeFile(
      join(home, "config/config2.yaml"),
      JSON.stringify({ llm: { api_type: "openai", model, api_key: "unused" } }),
    );
    return { METAGPT_PROJECT_ROOT: home };
  },
});
