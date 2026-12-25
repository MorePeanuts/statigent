import {
  KernelAPI,
  KernelConnection,
  ServerConnection,
} from "@jupyterlab/services";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { TaskEnvironment } from "./index.js";

const startupMs = 60_000;
const interruptMs = 5_000;

class TaskKernel extends KernelConnection {
  private restartCount = 0;

  override restart() {
    this.restartCount++;
    return super.restart();
  }

  override async requestKernelInfo() {
    const generation = this.restartCount;
    try {
      return await super.requestKernelInfo();
    } catch (error) {
      // Restart cancels the SDK's background WebSocket handshake. Its caller
      // only handles fulfillment. Keep failures from the new kernel visible.
      if (generation === this.restartCount) throw error;
      return undefined;
    }
  }

  // Retire the connection on autorestart to avoid racing explicit recovery.
  override async reconnect() {
    if (this.status === "autorestarting") {
      this.dispose();
      return;
    }
    await super.reconnect();
  }
}

/** A successful HTTP restart alone does not mean the new kernel can run code. */
async function waitForKernel(
  kernel: KernelConnection,
  operation: Promise<unknown>,
  signal: AbortSignal,
) {
  const abort = () => kernel.dispose();
  const disconnected = new Error("Kernel disconnected during startup.");
  const disposed = () => reject(signal.reason ?? disconnected);
  let reject: (reason: unknown) => void;
  const failure = new Promise<never>((_, fail) => {
    reject = fail;
    kernel.disposed.connect(disposed);
    signal.addEventListener("abort", abort);
    if (signal.aborted || kernel.isDisposed) disposed();
  });
  try {
    await Promise.race([operation, failure]);
  } catch (error) {
    kernel.dispose();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
    kernel.disposed.disconnect(disposed);
  }
}

/** A future completes only after both execute_reply and the matching idle message. */
export async function waitForExecution(
  future: ReturnType<KernelConnection["requestExecute"]>,
  interrupt: (signal: AbortSignal) => Promise<void>,
  timeoutSeconds: number,
  signal: AbortSignal,
) {
  let timedOut = false;
  let interruption: Promise<boolean> | undefined;
  let deadline: NodeJS.Timeout | undefined;
  const controller = new AbortController();
  const cancel = () => {
    if (interruption) return;
    timedOut = !signal.aborted;
    deadline = setTimeout(() => {
      controller.abort();
      future.dispose();
    }, interruptMs);
    interruption = interrupt(controller.signal).then(
      () => true,
      () => {
        future.dispose();
        return false;
      },
    );
  };
  const timer = setTimeout(cancel, timeoutSeconds * 1000);
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const reply = await future.done;
    // A delayed interrupt must not hit the next cell.
    const restart = interruption !== undefined && !(await interruption);
    return { reply, timedOut, restart };
  } catch (error) {
    if (!interruption) throw error;
    return { reply: undefined, timedOut, restart: true };
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(timer);
    clearTimeout(deadline);
    controller.abort();
    future.dispose();
  }
}

/** Forward SDK HTTP and WebSocket connections to the task's private Jupyter socket. */
export async function startJupyter(
  environment: TaskEnvironment,
  runtimeDir: string,
  forward: (client: Socket, path: string) => Promise<void> | void,
  signal: AbortSignal,
) {
  const socketPath = `${runtimeDir}/${randomUUID()}.sock`;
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
    const startup = AbortSignal.any([signal, AbortSignal.timeout(startupMs)]);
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
    const kernel = new TaskKernel({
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
    await waitForKernel(kernel, kernel.info, startup);
    return {
      kernel,
      get stateLost() {
        return stateLost || kernel.isDisposed;
      },
      interrupt(signal: AbortSignal) {
        return KernelAPI.interruptKernel(kernel.id, {
          ...settings,
          init: { signal },
        });
      },
      async restart(signal: AbortSignal) {
        stateLost = true;
        const ready = kernel.restart().then(() => kernel.requestKernelInfo());
        await waitForKernel(
          kernel,
          ready,
          AbortSignal.any([signal, AbortSignal.timeout(startupMs)]),
        );
        stateLost = false;
      },
      async dispose() {
        try {
          if (!exitError && !kernel.isDisposed)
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
