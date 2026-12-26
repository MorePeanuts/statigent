export const executionTimeout = {
  minimum: 1,
  maximum: 1800,
  default: 300,
} as const;

export function checkTimeout(seconds: number) {
  const { minimum, maximum } = executionTimeout;
  if (!Number.isInteger(seconds) || seconds < minimum || seconds > maximum)
    throw new RangeError(
      `Timeout must be an integer from ${minimum} to ${maximum} seconds.`,
    );
}
