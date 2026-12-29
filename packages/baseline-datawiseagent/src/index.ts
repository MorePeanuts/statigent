import { cp } from "node:fs/promises";
import { createPythonAgent } from "python-agent-runtime";

export { readTrajectory } from "python-agent-runtime";

const root = new URL("../python/", import.meta.url);
const setup = "pnpm --filter baseline-datawiseagent run setup";

export const runAnalysis = createPythonAgent({
  root,
  setup,
  sessionFile: "session.json",
  workspaceScript: new URL("workspace.py", root),
  async prepare(home) {
    // 上游从 cwd 加载配置，并在源码目录下写日志。每题单独复制，避免并发互相干扰。
    await cp(new URL(".venv/upstream/", root), home, { recursive: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") throw new Error(`请先运行 ${setup}`);
        throw error;
      },
    );
    // 上游导入时构造 OpenAI 客户端，实际请求由 PiChat 转发给公共桥接模块。
    return { OPENAI_API_KEY: "unused", PYTHON_DOTENV_DISABLED: "1" };
  },
});
