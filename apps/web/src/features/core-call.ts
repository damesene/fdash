import type { ClientResult, CoreClientError } from "@fdash-app/web-core";

/** A failed core call as an exception, for TanStack Query (which expects rejected promises). */
export class CoreCallError extends Error {
  readonly error: CoreClientError;

  constructor(error: CoreClientError) {
    super(error.message);
    this.name = "CoreCallError";
    this.error = error;
  }
}

/** The value of a call, or a {@link CoreCallError}. */
export async function callValue<T>(call: Promise<ClientResult<T>>): Promise<T> {
  const result = await call;
  if (!result.ok) throw new CoreCallError(result.error);
  return result.value;
}

/**
 * Whether TanStack Query should try a failed call again: only a lost connection, once. An answer
 * from the core (not found, access denied, invalid input) will not change by asking again, and
 * retrying it only delays the message (M2-12).
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && error instanceof CoreCallError && error.error.kind === "network";
}
