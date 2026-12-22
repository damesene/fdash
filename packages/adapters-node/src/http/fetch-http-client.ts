import type { HttpClient, HttpRequest, HttpResponse } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";

/**
 * {@link HttpClient} over the runtime's `fetch` (brief 8.8). Redirects are never followed
 * (`redirect: "manual"`), so every host a plugin reaches passes its allowlist; the request ends at
 * `timeoutMs` or when the job is cancelled, also while the body is still read.
 */
export class FetchHttpClient implements HttpClient {
  readonly #fetch: typeof fetch;

  constructor(fetchImpl: typeof fetch = globalThis.fetch) {
    this.#fetch = fetchImpl;
  }

  async fetch(request: HttpRequest): Promise<Result<HttpResponse, DomainError>> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (request.signal.aborted) return err(domainError("CANCELLED", "The job was cancelled"));
    request.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, request.timeoutMs);
    const release = () => {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
    };
    let response: Response;
    try {
      response = await this.#fetch(request.url, {
        method: request.method,
        headers: request.headers.map(({ name, value }) => [name, value]),
        ...(request.body === undefined ? {} : { body: request.body }),
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (error) {
      release();
      return err(
        request.signal.aborted
          ? domainError("CANCELLED", "The job was cancelled")
          : domainError("IO_ERROR", "The HTTP request failed", { reason: String(error) }),
      );
    }
    const headers: { name: string; value: string }[] = [];
    response.headers.forEach((value, name) => {
      headers.push({ name, value });
    });
    return ok({ status: response.status, headers, body: bodyOf(response, release) });
  }
}

async function* bodyOf(response: Response, release: () => void): AsyncGenerator<Uint8Array> {
  try {
    if (response.body === null) return;
    for await (const chunk of response.body) yield chunk;
  } finally {
    release();
  }
}
