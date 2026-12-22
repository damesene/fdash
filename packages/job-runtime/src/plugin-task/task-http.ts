import { pumpToStream, RuntimeFailure, runtimeError } from "@fdash-app/adapters-node";
import type { CancellationSignal, HttpClient, OutgoingBinaryStream } from "@fdash-app/application";
import { networkAllows, type pluginRuntime } from "@fdash-app/contracts";

/** A request without `timeoutMs` ends after this long; a longer one is cut to the maximum. */
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

/**
 * Serves a task's `http.fetch` (WIT `http`): checks the URL against the allowlist, makes the
 * request through the worker's {@link HttpClient} (the sandbox has no network) and sends the body
 * on a binary stream toward the plugin, which is announced in the answer.
 */
export async function serveHttpFetch(
  request: pluginRuntime.HttpRequest,
  deps: {
    readonly http: HttpClient | undefined;
    readonly allowlist: readonly string[];
    readonly signal: CancellationSignal & { readonly aborted: boolean };
    readonly openStream: () => OutgoingBinaryStream;
  },
): Promise<pluginRuntime.HttpResponse> {
  if (deps.http === undefined) {
    throw new RuntimeFailure(runtimeError("unsupported", "This worker cannot make HTTP requests"));
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    throw new RuntimeFailure(runtimeError("invalidInput", "The URL is not valid"));
  }
  if (!networkAllows(url, deps.allowlist)) {
    throw new RuntimeFailure(
      runtimeError("permissionDenied", `'${url.host}' is not in the plugin's network permission`),
    );
  }
  if (request.body?.tag === "stream") {
    throw new RuntimeFailure(runtimeError("unsupported", "Streamed request bodies are not supported yet"));
  }
  const response = await deps.http.fetch({
    method: request.method,
    url: url.href,
    headers: request.headers,
    ...(request.body === undefined ? {} : { body: request.body.val }),
    timeoutMs: Math.min(request.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
    signal: deps.signal,
  });
  if (!response.ok) {
    throw new RuntimeFailure(
      runtimeError(response.error.code === "CANCELLED" ? "cancelled" : "ioError", response.error.message),
    );
  }
  const stream = deps.openStream();
  void pumpToStream(response.value.body, stream, () => deps.signal.aborted);
  return { status: response.value.status, headers: [...response.value.headers], body: stream.id };
}
