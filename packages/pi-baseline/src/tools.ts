import { relative } from "node:path";
import {
  defineTool,
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { TaskEnvironment } from "environment";

export function createEnvironmentTools(environment: TaskEnvironment) {
  const { cwd } = environment;
  const localPath = (absolutePath: string) => relative(cwd, absolutePath);
  const readFile = async (path: string) =>
    Buffer.from(await environment.readFile(localPath(path)));
  const writeFile = (path: string, text: string) =>
    environment.writeFile(localPath(path), Buffer.from(text));

  const read = createReadToolDefinition(cwd, {
    operations: {
      access: (path) => environment.access(localPath(path), "read"),
      readFile,
      createReadStream: (path, { signal }) =>
        environment.readChunks(localPath(path), signal),
      async detectImageMimeType(path) {
        for await (const chunk of environment.readChunks(localPath(path))) {
          const bytes = Buffer.from(chunk);
          if (
            bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
          )
            return "image/png";
          if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
            return "image/jpeg";
          if (/^GIF8[79]a/.test(bytes.toString("ascii", 0, 6)))
            return "image/gif";
          if (
            bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP"
          )
            return "image/webp";
          if (bytes.toString("ascii", 0, 2) === "BM") return "image/bmp";
          break;
        }
        return null;
      },
    },
  });

  const write = createWriteToolDefinition(cwd, {
    operations: {
      mkdir: (path) => environment.mkdir(localPath(path)),
      writeFile,
    },
  });

  const edit = createEditToolDefinition(cwd, {
    operations: {
      access: (path) => environment.access(localPath(path), "edit"),
      readFile,
      writeFile,
    },
  });

  const bash = createBashToolDefinition(cwd, {
    operations: {
      async exec(command, _cwd, { signal, timeout, onData }) {
        const signals = signal ? [signal] : [];
        const deadline =
          timeout === undefined
            ? undefined
            : AbortSignal.timeout(Math.ceil(timeout * 1000));
        if (deadline) signals.push(deadline);
        try {
          return await environment.exec(
            { executable: "bash", args: ["-c", command] },
            {
              signal: AbortSignal.any(signals),
              onData: (chunk) => onData(Buffer.from(chunk)),
            },
          );
        } catch (error) {
          if (signal?.aborted) throw new Error("aborted");
          if (deadline?.aborted) throw new Error(`timeout:${timeout}`);
          throw error;
        }
      },
    },
  });

  return [
    defineTool(read),
    defineTool(write),
    defineTool(edit),
    defineTool(bash),
  ];
}
