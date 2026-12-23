import { API_VERSION, API_VERSION_HEADER, type ApiError, BUILD_VERSION_HEADER } from "@fdash-app/contracts";
import { HTTP_STATUS_BY_CODE } from "../http/http-status.ts";
import { DEFAULT_CSP } from "../http/security-headers.ts";
import type { StartedSource } from "../shared/started-source.ts";

/** What a response body may be. */
type ResponseBody = ConstructorParameters<typeof Response>[0];

/**
 * Builds the fetch transport's responses: every one names the API and build version (C3) and gets
 * the policy that allows nothing unless it set its own, as the HTTP server does.
 */
export class FetchResponses {
  readonly #version: string;

  constructor(version: string) {
    this.#version = version;
  }

  respond(status: number, headers: Readonly<Record<string, string>>, body?: ResponseBody): Response {
    const all = new Headers(headers);
    all.set(API_VERSION_HEADER, API_VERSION);
    all.set(BUILD_VERSION_HEADER, this.#version);
    if (!all.has("content-security-policy")) all.set("content-security-policy", DEFAULT_CSP);
    // A body is never sent with 204, 304 or for HEAD (the caller passes none then).
    return new Response(status === 204 || status === 304 ? null : (body ?? null), { status, headers: all });
  }

  json(status: number, value: unknown, headers: Readonly<Record<string, string>> = {}): Response {
    return this.respond(
      status,
      { ...headers, "content-type": "application/json; charset=utf-8" },
      JSON.stringify(value),
    );
  }

  /** An error body of the contracts with the status of its code (brief 5.5). */
  error(body: ApiError, headers: Readonly<Record<string, string>> = {}): Response {
    return this.json(HTTP_STATUS_BY_CODE[body.error.code], body, headers);
  }
}

/**
 * A started source as a response body: a consumer that stops early releases the source, and
 * `onCancel` hears about it (a download job is cancelled then).
 */
export function streamBody(source: StartedSource, onCancel?: () => void): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done === true) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        // A failure after the headers (the file shrank) ends the body short.
        controller.error(error);
      }
    },
    cancel() {
      source.close();
      onCancel?.();
    },
  });
}

/** A request body as the core's byte source (`undefined` when the request has none). */
export function requestBytes(request: Request): AsyncIterable<Uint8Array> | undefined {
  return request.body ?? undefined;
}

/** A request's `Content-Length` as a number, when it has a valid one. */
export function requestLength(headers: Headers): number | undefined {
  const text = headers.get("content-length");
  if (text === null || !/^\d+$/.test(text)) return undefined;
  const length = Number(text);
  return Number.isSafeInteger(length) ? length : undefined;
}
