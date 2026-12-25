import type { pluginRuntime } from "@fdash-app/contracts";

/** An error a handler throws for an expected failure; the core shows its message. */
export function pluginError(
  code: pluginRuntime.ErrorCode,
  message: string,
): Error & pluginRuntime.PluginError {
  return Object.assign(new Error(message), { code });
}

/** Every code, so that the compiler asks for a new one. */
const CODES: Readonly<Record<pluginRuntime.ErrorCode, true>> = {
  notFound: true,
  alreadyExists: true,
  notADirectory: true,
  permissionDenied: true,
  invalidInput: true,
  unsupported: true,
  cancelled: true,
  timeout: true,
  ioError: true,
  noSpace: true,
  busy: true,
  changed: true,
  pluginError: true,
};

/**
 * Why a call to fdash failed, of what it threw; `undefined` when that is no error of fdash or of
 * `pluginError`. A code this version of the SDK does not know is an `ioError`.
 */
export function errorCodeOf(error: unknown): pluginRuntime.ErrorCode | undefined {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (typeof code !== "string") return undefined;
  return Object.hasOwn(CODES, code) ? (code as pluginRuntime.ErrorCode) : "ioError";
}
