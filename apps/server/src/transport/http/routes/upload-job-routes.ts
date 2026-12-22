import type { Readable } from "node:stream";
import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { contentLength, drainAtMost, REFUSED_BODY_DRAIN_BYTES } from "../drain-body.ts";
import { type HttpContext, prepareRequest, sendApiError } from "../register-route.ts";

/**
 * `PUT /jobs/:id/files/:index` (owner decision 2026-12-21, ADR-0029): streams each file of an
 * upload job (started with the JSON route `POST /jobs/upload`) as raw bytes, never buffered or
 * parsed as JSON (its own Fastify scope hands the request stream through, like `PUT /fs/upload`).
 * The browser going away mid-file stops the write and fails the job; a repeated request for a
 * received file is answered without writing. A body whose `Content-Length` is not the file's
 * announced size is refused before anything is written, one that runs past it is cut off.
 */
export function registerUploadJobRoutes(app: FastifyInstance, context: HttpContext): void {
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.sendUploadFile.method,
      url: `${API_PREFIX}${routes.sendUploadFile.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, "sendUploadFile");
        if (!prepared.ok) return sendApiError(reply, prepared.error);
        const body = request.body as Readable | undefined;
        const gone = new AbortController();
        // A browser that goes away mid-file stops the write; the job fails (UPLOAD_INTERRUPTED).
        request.raw.once("close", () => {
          if (!request.raw.complete) gone.abort();
        });
        const outcome = await context.api.streams.sendUploadFile(
          prepared.value,
          body,
          gone.signal,
          contentLength(request.headers),
        );
        // A received file answered again, or a refused one, leaves the body unread: drain a little
        // of it so the connection is reusable, never all of it.
        if (body !== undefined) drainAtMost(body, REFUSED_BODY_DRAIN_BYTES);
        if (!outcome.ok) return sendApiError(reply, outcome.error);
        return reply.code(200).send(outcome.value);
      },
    });
  });
}
