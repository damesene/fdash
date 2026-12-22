import type { Readable } from "node:stream";
import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { contentLength, drainAtMost, REFUSED_BODY_DRAIN_BYTES } from "../drain-body.ts";
import { type HttpContext, prepareRequest, sendApiError } from "../register-route.ts";

/**
 * `PUT /fs/upload` (F-19): the body is the file's raw bytes, streamed into the root and never
 * buffered or parsed as JSON. The route lives in its own Fastify scope, whose body parser hands
 * the request stream through. An idempotency key makes a repeated upload return the first result
 * without writing again (ADR-0017, in the core API). A body larger than uploads allow is refused
 * by its `Content-Length` before anything is written, or cut off where it passes the limit; what
 * is left of a refused body is read only up to {@link REFUSED_BODY_DRAIN_BYTES}, then the
 * connection is closed.
 */
export function registerUploadRoute(app: FastifyInstance, context: HttpContext): void {
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.upload.method,
      url: `${API_PREFIX}${routes.upload.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, "upload");
        if (!prepared.ok) return sendApiError(reply, prepared.error);
        const body = request.body as Readable | undefined;
        const abort = new AbortController();
        // A client that goes away mid-upload stops the write; its temporary file is removed.
        request.raw.once("close", () => {
          if (!request.raw.complete) abort.abort();
        });
        const { outcome, replayed } = await context.api.streams.upload(
          prepared.value,
          body,
          abort.signal,
          contentLength(request.headers),
        );
        // A replayed or refused answer leaves the body unread; drain a little of it so the
        // connection is reusable, never all of it.
        if (body !== undefined && (replayed || !outcome.ok)) drainAtMost(body, REFUSED_BODY_DRAIN_BYTES);
        if (!outcome.ok) return sendApiError(reply, outcome.error);
        return reply.code(200).send(outcome.value);
      },
    });
  });
}
