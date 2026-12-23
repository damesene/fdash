import { Readable } from "node:stream";
import type { ContentReader } from "@fdash-app/core-api";
import { type DomainError, ok, type Result } from "@fdash-app/domain";
import type { FastifyReply, FastifyRequest } from "fastify";
import { answerContent } from "../shared/content-answer.ts";
import { type StartedSource, startSource } from "../shared/started-source.ts";
import { type HttpContext, sendApiError, sendError } from "./register-route.ts";

export interface ContentResponseOptions {
  readonly disposition: "inline" | "attachment";
  /** Security and sharing headers of every answer, errors included. */
  readonly headers: Readonly<Record<string, string>>;
  readonly cacheControl: string;
}

/**
 * Answers a file content request (GET or HEAD) with `Range` support (`answerContent`): 416 for a
 * range outside the file, 206 for a satisfiable range, the content type inline only for passive
 * types (brief 12).
 */
export async function sendContent(
  request: FastifyRequest,
  reply: FastifyReply,
  context: HttpContext,
  read: ContentReader,
  options: ContentResponseOptions,
): Promise<FastifyReply> {
  reply.headers(options.headers);
  const answer = await answerContent(read, {
    range: request.headers.range,
    head: request.method === "HEAD",
    disposition: options.disposition,
    cacheControl: options.cacheControl,
  });
  if (answer.kind === "unsatisfiable") return reply.code(416).headers(answer.headers).send();
  if (answer.kind === "failed") {
    return answer.error.from === "api"
      ? sendApiError(reply, answer.error.body)
      : sendError(reply, answer.error.error, context);
  }
  reply.code(answer.status).headers(answer.headers);
  // A failure after this point (the file shrank) aborts the response; the client sees a short body.
  return answer.body === undefined ? reply.send() : reply.send(toReadable(answer.body));
}

/** Reads the first chunk of `source`, then streams it and the rest; a failure before that is a value. */
export async function startStream(source: AsyncIterable<Uint8Array>): Promise<Result<Readable, DomainError>> {
  const started = await startSource(source);
  return started.ok ? ok(toReadable(started.value)) : started;
}

function toReadable(source: StartedSource): Readable {
  const stream = Readable.from(source, { objectMode: false });
  // A response destroyed early must release the provider's file handle.
  stream.once("close", () => source.close());
  return stream;
}
