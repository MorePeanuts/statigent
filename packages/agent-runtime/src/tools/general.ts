import {
  createBashToolDefinition,
  defineTool,
} from "@earendil-works/pi-coding-agent";
import type { TaskEnvironment } from "environment";
import { createFileTools } from "./files.js";

export function createGeneralTools(environment: TaskEnvironment) {
  const files = createFileTools(environment);
  const bash = createBashToolDefinition(environment.cwd, {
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

  return [...files, defineTool(bash)];
}
