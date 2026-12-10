import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createLocalEnvironment,
  createDockerEnvironment,
} from "../dist/index.js";

for (const [backend, createEnvironment] of [
  ["local", createLocalEnvironment],
  ["docker", createDockerEnvironment],
]) {
  test(`${backend} notebook session`, { timeout: 120_000 }, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "statigent-notebook-test-"));
    let env;
    t.after(async () => {
      try {
        await env?.dispose();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
    const sourcePath = join(directory, "input.txt");
    await writeFile(sourcePath, "41");
    env = await createEnvironment({
      notebook: true,
      directory: join(directory, "task"),
      files: [{ sourcePath, workspacePath: "data/input.txt" }],
    });

    const nb = env.notebook;
    const [first, last] = await Promise.all([
      nb.insertCell(
        'import os, sys\nassert sys.prefix == os.environ["VIRTUAL_ENV"]\nx = int(open("data/input.txt").read())',
      ),
      nb.insertCell(
        "import matplotlib.pyplot as plt\nplt.plot([1, 2]); plt.show()",
      ),
    ]);
    const second = await nb.insertCell('print("value:"); x + 1', first);
    assert.deepEqual(
      (await nb.listCells()).map((cell) => cell.id),
      [first, second, last],
    );
    assert.equal((await nb.runCell(first)).status, "ok");
    const value = await nb.runCell(second);
    assert.match(value.outputs[0].text, /value:/);
    assert.equal(value.outputs.at(-1).text, "42");
    assert.ok(
      (await nb.runCell(last)).outputs.some(
        (o) => o.type === "image" && o.mimeType === "image/png",
      ),
    );
    await nb.editCell(first, "y = 40");
    assert.equal((await nb.getCell(first)).status, "modified");
    assert.deepEqual(
      (await nb.restartAndRunAll()).map((cell) => cell.status),
      ["ok", "error", "unrun"],
    );
    assert.match((await nb.getCell(second)).outputs.at(-1).text, /NameError/);
    await nb.editCell(
      last,
      'from IPython.display import display\nh = display("before", display_id=True)',
    );
    await nb.runCell(last);
    await nb.editCell(second, 'h.update("after")');
    await nb.runCell(second);
    assert.match((await nb.getCell(last)).outputs[0].text, /after/);
    await nb.deleteCell(last);
    const sleeper = await nb.insertCell("import time\ntime.sleep(30)");
    await assert.rejects(nb.runCell(sleeper, AbortSignal.timeout(500)));
    await nb.editCell(sleeper, "y + 2");
    assert.equal((await nb.runCell(sleeper)).outputs.at(-1).text, "42");
    const verified = await env.exec(
      {
        executable: "python",
        args: [
          "-c",
          'import nbformat; nbformat.validate(nbformat.read("analysis.ipynb", as_version=4))',
        ],
      },
      { onData: () => {} },
    );
    assert.equal(verified.exitCode, 0);
    await env.dispose();
    await assert.rejects(nb.listCells());
    const workspace =
      backend === "docker"
        ? join(env.hostWorkspaceDir, "workspace")
        : env.hostWorkspaceDir;
    const saved = JSON.parse(
      await readFile(join(workspace, "analysis.ipynb"), "utf8"),
    );
    assert.deepEqual(
      saved.cells.map((cell) => cell.id),
      [first, second, sleeper],
    );
  });
}
