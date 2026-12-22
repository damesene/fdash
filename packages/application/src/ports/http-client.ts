import type { DomainError, Result } from "@fdash-app/domain";
import type { CancellationSignal } from "./cancellation-signal.ts";
import type { ByteSource } from "./vfs-provider.ts";

/** One HTTP request a plugin task asked for, already checked against its network allowlist. */
export interface HttpRequest {
  readonly method: string;
  /** An absolute `http:` or `https:` URL. */
  readonly url: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
  /** A text body; streamed request bodies are not supported yet. */
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal: CancellationSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
  /** The body as it arrives; reading it after the request's signal aborted fails. */
  readonly body: ByteSource;
}

/**
 * Outgoing HTTP for plugin tasks (brief 8.8, `http.fetch`). The caller checks the allowlist; the
 * client never follows redirects, so a redirect to another host reaches the plugin as a 3xx answer
 * whose `location` it may request again (checked again).
 *
 * Errors: `IO_ERROR` when no answer arrives (connection refused, DNS, TLS, timeout), `CANCELLED`
 * when the signal aborted first.
 */
export interface HttpClient {
  fetch(request: HttpRequest): Promise<Result<HttpResponse, DomainError>>;
}
