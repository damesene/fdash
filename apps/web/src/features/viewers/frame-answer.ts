import type { ErrorBody } from "@fdash-app/contracts";
import type { ClientResult, CoreClientError, FrameCallResult } from "@fdash-app/web-core";

/** A failure as the frame protocol says it: the core's code, or `IO_ERROR` when it was not reached. */
function errorBody(error: CoreClientError): ErrorBody {
  return error.kind === "api"
    ? { code: error.code, message: error.message }
    : { code: error.kind === "protocol" ? "PROTOCOL_ERROR" : "IO_ERROR", message: error.message };
}

/** The core's answer as a page gets it. */
export function frameAnswer<T>(result: ClientResult<T>): FrameCallResult {
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: errorBody(result.error) };
}
