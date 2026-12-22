import type { RuntimeError } from "@fdash-app/adapters-node";
import { pluginRuntime } from "@fdash-app/contracts";

/**
 * How a host import fails inside plugin code: an `Error` carrying the WIT `plugin-error` fields, so
 * a plugin reads `error.code` and a rethrown error keeps its code on the way back to the core.
 */
export class PluginCallError extends Error {
  readonly code: pluginRuntime.ErrorCode;
  readonly details: pluginRuntime.JsonValue | undefined;

  constructor(error: RuntimeError) {
    super(error.message);
    this.name = "PluginCallError";
    this.code = error.code;
    this.details = error.details;
  }
}

/** What plugin code threw, as a `plugin-error`: its `code` when it carries a valid one. */
export function pluginErrorOf(error: unknown): RuntimeError {
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown; details?: unknown };
    const code = pluginRuntime.ErrorCodeSchema.safeParse(record.code);
    if (code.success) {
      const details = pluginRuntime.JsonValueSchema.safeParse(record.details);
      return {
        code: code.data,
        message: typeof record.message === "string" ? record.message : "",
        ...(record.details !== undefined && details.success ? { details: details.data } : {}),
      };
    }
  }
  return { code: "pluginError", message: messageOf(error).slice(0, 2_000) };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
