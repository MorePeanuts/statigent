import {
  KernelAPI,
  KernelConnection,
  ServerConnection,
} from "@jupyterlab/services";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { TaskEnvironment } from "./index.js";

/** Forward SDK HTTP and WebSocket connections to the task's private Jupyter socket. */
export async function startJupyter(
  environment: TaskEnvironment,
  runtimeDir: string,
  forward: (client: Socket, path: string) => Promise<void> | void,
  signal: AbortSignal,
) {
  const socketPath = runtimeDir + "/server.sock";
  const token = randomUUID();
  const clients = new Set<Socket>();
  const proxy = createServer((client) => {
    clients.add(client);
    client.on("error", () => client.destroy());
    client.once("close", () => clients.delete(client));
    Promise.resolve(forward(client, socketPath)).catch(() => client.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  if (!address || typeof address === "string")
    throw new Error("Invalid Jupyter proxy address");
  const baseUrl = `http://127.0.0.1:${address.port}/`;
  const stop = new AbortController();
  const settings = ServerConnection.makeSettings({
    baseUrl,
    token,
    appendToken: true,
  });
  let log = "";
  let exitError: Error | undefined;
  const exited = environment
    .exec(
      {
        executable: "env",
        args: [
          `JUPYTER_RUNTIME_DIR=${runtimeDir}`,
          `IPYTHONDIR=${runtimeDir}/ipython`,
          `JUPYTER_CONFIG_DIR=${runtimeDir}/config`,
          `JUPYTER_DATA_DIR=${runtimeDir}/data`,
          `JUPYTER_TOKEN=${token}`,
          "python",
          "-I",
          "-m",
          "jupyter_server",
          "--no-browser",
          "--ServerApp.allow_root=True",
          "--ServerApp.terminals_enabled=False",
          `--ServerApp.sock=${socketPath}`,
          `--ServerApp.root_dir=${environment.cwd}`,
        ],
      },
      {
        signal: stop.signal,
        onData: (chunk) => {
          log = (log + Buffer.from(chunk)).slice(-2048);
        },
      },
    )
    .then(
      ({ exitCode }) => {
        exitError = new Error(
          `Jupyter Server exited (${exitCode}): ${log.replaceAll(token, "[token]")}`,
        );
      },
      (error) => {
        exitError = error;
      },
    );
  async function close() {
    stop.abort();
    for (const client of clients) client.destroy();
    proxy.close();
    await exited;
  }
  try {
    const startup = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
    for (;;) {
      startup.throwIfAborted();
      if (exitError) throw exitError;
      try {
        const ready = await fetch(baseUrl + "api/status", {
          headers: { Authorization: "token " + token },
          signal: startup,
        });
        await ready.arrayBuffer();
        if (ready.ok) break;
      } catch {
        startup.throwIfAborted();
      }
      await delay(150, undefined, { signal: startup });
    }
    const model = await KernelAPI.startNew(
      { name: "python3" },
      { ...settings, init: { signal: startup } },
    );
    const kernel = new KernelConnection({
      model,
      serverSettings: settings,
      handleComms: false,
    });
    let stateLost = false;
    kernel.statusChanged.connect((_kernel, status) => {
      if (status === "autorestarting" || status === "dead") stateLost = true;
    });
    // Reject outstanding SDK futures if the server process exits unexpectedly.
    void exited.then(() => kernel.dispose());
    return {
      kernel,
      get stateLost() {
        return stateLost || kernel.isDisposed;
      },
      async restart() {
        await kernel.restart();
        stateLost = false;
      },
      async dispose() {
        try {
          if (!exitError)
            await KernelAPI.shutdownKernel(kernel.id, {
              ...settings,
              init: { signal: AbortSignal.timeout(5000) },
            });
        } finally {
          kernel.dispose();
          await close();
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
