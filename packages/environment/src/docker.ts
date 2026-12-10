import { NotebookSession } from "./notebook.js";
import { startJupyter } from "./jupyter.js";
import Docker from "dockerode";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { PassThrough, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import {
  mkdir,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, posix, relative } from "node:path";
import type { TaskEnvironment } from "./index.js";
import {
  createWorkspaceDirectory,
  prepareInputs,
  type WorkspaceOptions,
} from "./workspace.js";

const cwd = "/workspace";
const image = "statigent-python:local";

async function connectDocker() {
  const configDir = process.env.DOCKER_CONFIG || join(homedir(), ".docker");
  let context = process.env.DOCKER_CONTEXT;
  if (!context && !process.env.DOCKER_HOST) {
    const config = await readFile(join(configDir, "config.json"), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "{}";
      },
    );
    context = JSON.parse(config).currentContext;
  }
  if (!context || context === "default") return new Docker();
  const id = createHash("sha256").update(context).digest("hex");
  const metadata = await readFile(
    join(configDir, "contexts", "meta", id, "meta.json"),
    "utf8",
  );
  const host = JSON.parse(metadata).Endpoints?.docker?.Host;
  if (typeof host !== "string" || !host.startsWith("unix://")) {
    throw new Error(
      `Docker context ${context} 需要本机 Unix socket 才能挂载任务文件`,
    );
  }
  return new Docker({ socketPath: host.slice("unix://".length) });
}

export async function createDockerEnvironment(
  options: WorkspaceOptions = {},
): Promise<TaskEnvironment> {
  const docker = await connectDocker();
  const hostWorkspaceDir = await createWorkspaceDirectory(options);
  // 仅挂载任务产物目录，会话记录和评分由宿主机写入上一级。
  const workspace = join(hostWorkspaceDir, "workspace");
  let createdWorkspace = false;
  let container: Docker.Container | undefined;
  let cleanupInputs: (() => Promise<void>) | undefined;
  let disposal: Promise<void> | undefined;

  async function cleanup() {
    if (container) await container.remove({ force: true });
    await cleanupInputs?.();
    if (options.directory === undefined)
      await rm(hostWorkspaceDir, { recursive: true, force: true });
  }

  try {
    await mkdir(workspace);
    createdWorkspace = true;
    const mounts: Docker.MountSettings[] = [
      { Type: "bind", Source: workspace, Target: cwd },
    ];
    cleanupInputs = await prepareInputs(
      workspace,
      options.files ?? [],
      async (file, target) => {
        const source = await realpath(file.sourcePath);
        if (!(await stat(source)).isFile())
          throw new Error("任务输入必须是普通文件");
        mounts.push({
          Type: "bind",
          Source: source,
          Target: posix.join(cwd, relative(workspace, target)),
          ReadOnly: true,
        });
        await writeFile(target, "", { flag: "wx" });
      },
    );
    container = await docker.createContainer({
      Image: image,
      Cmd: ["sleep", "infinity"],
      WorkingDir: cwd,
      User: `${process.getuid!()}:${process.getgid!()}`,
      HostConfig: {
        Init: true,
        NetworkMode: "none",
        ReadonlyRootfs: true,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        Tmpfs: { "/tmp": "rw,nosuid,nodev,mode=1777" },
        Mounts: mounts,
      },
    });
    await container.start();
  } catch (error) {
    await cleanup();
    if (createdWorkspace && options.directory !== undefined)
      await rmdir(workspace);
    throw error;
  }

  async function start(args: string[], onStderr: (chunk: Buffer) => void) {
    if (removed) throw new Error("任务环境已释放");
    const exec = await container!.exec({
      Cmd: args,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
    });
    const socket = await exec.start({ hijack: true, stdin: true });
    const stdout = new PassThrough();
    docker.modem.demuxStream(
      socket,
      stdout,
      new Writable({
        write(chunk, _encoding, done) {
          onStderr(chunk);
          done();
        },
      }),
    );
    // demuxStream 不传递背压。消费者读取较慢时，暂停底层连接。
    socket.on("data", () => {
      if (stdout.writableNeedDrain) socket.pause();
    });
    stdout.on("drain", () => socket.resume());
    void finished(socket, { writable: false }).then(
      () => stdout.end(),
      (error) => stdout.destroy(error),
    );
    return {
      socket,
      stdout,
      async exitCode() {
        const status = await exec.inspect();
        if (status.Running || status.ExitCode == null)
          throw new Error("Docker 未返回命令退出状态");
        return status.ExitCode;
      },
    };
  }

  async function fileCommand(path: string, script: string) {
    const normalized = posix.normalize(path);
    if (
      posix.isAbsolute(path) ||
      normalized === ".." ||
      normalized.startsWith("../")
    )
      throw new Error("路径超出任务工作区");
    const target = posix.join(cwd, normalized).replace(/\/$/, "");
    let stderr = "";
    const proc = await start(
      [
        "sh",
        "-c",
        'test "$(realpath -m -- "$1")" = "$1" || { echo "工作区文件路径无效" >&2; exit 1; }; ' +
          script,
        "file",
        target,
      ],
      (chunk) => {
        stderr = (stderr + chunk).slice(-4096);
      },
    );
    async function check() {
      if ((await proc.exitCode()) !== 0)
        throw new Error(stderr.trim() || `无法访问工作区路径：${path}`);
    }
    return { ...proc, check };
  }

  async function fileOperation(
    path: string,
    script: string,
    input?: Uint8Array,
  ) {
    const { socket, stdout, check } = await fileCommand(path, script);
    try {
      stdout.resume();
      socket.end(input);
      await finished(stdout);
      await check();
    } finally {
      socket.destroy();
    }
  }

  async function* readChunks(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { socket, stdout, check } = await fileCommand(
      path,
      'test -f "$1" && exec cat -- "$1"',
    );
    const abort = () => socket.destroy();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      signal?.throwIfAborted();
      socket.end();
      yield* stdout;
      signal?.throwIfAborted();
      await check();
    } finally {
      signal?.removeEventListener("abort", abort);
      socket.destroy();
    }
  }

  let removed = false;
  const notebook = options.notebook
    ? new NotebookSession(workspace, (signal) =>
        startJupyter(
          environment,
          "/tmp/statigent-jupyter",
          async (client, path) => {
            // Forward HTTP and WebSocket bytes through Docker exec without publishing a port.
            const { socket, stdout } = await start(
              ["socat", "STDIO", "UNIX-CONNECT:" + path],
              () => {},
            );
            if (client.destroyed) {
              socket.destroy();
              return;
            }
            client.once("close", () => socket.destroy());
            stdout.on("error", () => client.destroy());
            stdout.pipe(client);
            client.pipe(socket);
          },
          signal,
        ),
      )
    : undefined;
  const environment: TaskEnvironment = {
    notebook,
    cwd,
    hostWorkspaceDir,
    access(path, mode) {
      return fileOperation(
        path,
        mode === "edit" ? 'test -r "$1" && test -w "$1"' : 'test -r "$1"',
      );
    },
    mkdir(path) {
      return fileOperation(path, 'mkdir -p -- "$1"');
    },
    writeFile(path, content) {
      return fileOperation(path, 'cat > "$1"', content);
    },
    readChunks,
    async readFile(path) {
      const chunks: Buffer[] = [];
      for await (const chunk of readChunks(path)) chunks.push(chunk);
      return Buffer.concat(chunks);
    },
    async exec(command, { signal, onData }) {
      signal?.throwIfAborted();
      const { socket, stdout, exitCode } = await start(
        [
          "python",
          "-I",
          "/opt/statigent/run-command.py",
          command.executable,
          ...command.args,
        ],
        onData,
      );
      const abort = () => socket.end();
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      try {
        stdout.on("data", onData);
        await finished(stdout);
        signal?.throwIfAborted();
        return { exitCode: await exitCode() };
      } finally {
        signal?.removeEventListener("abort", abort);
        socket.destroy();
      }
    },
    dispose() {
      return (disposal ??= (notebook?.dispose() ?? Promise.resolve()).finally(
        async () => {
          removed = true;
          await cleanup();
        },
      ));
    },
  };
  return environment;
}
