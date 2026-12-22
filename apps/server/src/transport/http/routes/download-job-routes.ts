import { API_PREFIX, routes } from "@fdash-app/contracts";
import { displayName } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS, contentDisposition } from "../content-headers.ts";
import { startStream } from "../content-response.ts";
import { type HttpContext, prepareRequest, sendApiError, sendError } from "../register-route.ts";

/**
 * `GET /jobs/:id/download` (ADR-0033): starts a download job (created with the JSON route
 * `POST /jobs/download`) and streams the file the plugin writes, as an attachment, without a
 * length (it is not known before the end). Nothing is written to disk. The response waits for the
 * first bytes, so a job that fails before them is answered with its error; a failure later ends
 * the response short. The browser going away cancels the job.
 */
export function registerDownloadJobRoutes(app: FastifyInstance, context: HttpContext): void {
  app.route({
    method: "GET",
    url: `${API_PREFIX}${routes.downloadJob.path}`,
    handler: async (request, reply) => {
      reply.headers(CONTENT_SECURITY_HEADERS);
      const prepared = await prepareRequest(request, context, "downloadJob");
      if (!prepared.ok) return sendApiError(reply, prepared.error);
      const file = await context.api.streams.downloadJob(prepared.value);
      if (!file.ok) return sendApiError(reply, file.error);
      // The browser going away (also while the job waits for a worker) cancels the job.
      reply.raw.once("close", () => {
        if (!reply.raw.writableFinished) file.value.cancel();
      });
      const body = await startStream(file.value.bytes);
      if (!body.ok) return sendError(reply, body.error, context);
      reply.headers({
        "content-type": file.value.mime,
        "content-disposition": contentDisposition("attachment", displayName(file.value.fileName)),
        "cache-control": "no-store",
      });
      return reply.send(body.value);
    },
  });
}
