import type { pluginRuntime } from "@fdash-app/contracts";

/** An error a handler throws for an expected failure; the core shows its message. */
export function pluginError(
  code: pluginRuntime.ErrorCode,
  message: string,
): Error & pluginRuntime.PluginError {
  return Object.assign(new Error(message), { code });
}
