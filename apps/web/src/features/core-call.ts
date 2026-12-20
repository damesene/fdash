import type { ClientResult, CoreClientError } from "@fdash/web-core";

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
