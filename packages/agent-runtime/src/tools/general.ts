import {
  createBashToolDefinition,
  defineTool,
} from "@earendil-works/pi-coding-agent";
import {
  checkTimeout,
  executionTimeout,
  type TaskEnvironment,
} from "environment";
import { Type } from "typebox";
import { createFileTools } from "./files.js";

export function createGeneralTools(environment: TaskEnvironment) {
  const files = createFileTools(environment);
  const bash = createBashToolDefinition(environment.cwd, {
    operations: {
      async exec(
        command,
        _cwd,
        { signal, timeout = executionTimeout.default, onData },
      ) {
        checkTimeout(timeout);
        const deadline = AbortSignal.timeout(timeout * 1000);
        try {
          return await environment.exec(
            { executable: "bash", args: ["-c", command] },
            {
              signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
              onData: (chunk) => onData(Buffer.from(chunk)),
            },
          );
        } catch (error) {
          if (signal?.aborted) throw new Error("aborted");
          if (deadline.aborted) throw new Error(`timeout:${timeout}`);
          throw error;
        }
      },
    },
  });

  const parameters = Type.Object({
    ...bash.parameters.properties,
    timeout: Type.Optional(
      Type.Integer({
        ...executionTimeout,
        description: `Time limit in seconds for the entire command, including pipelines. Defaults to ${executionTimeout.default}.`,
      }),
    ),
  });
  return [...files, defineTool({ ...bash, parameters })];
}
