import { API_PREFIX, routes } from "@fdash/contracts";
import { fromPathDto } from "@fdash/core-api/wire";
import { displayName, type JobId, ok, type VfsPath } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS, contentDisposition } from "../content-headers.ts";
import { startStream } from "../content-response.ts";
import { toJobDto } from "../mappers.ts";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";

/**
 * Download jobs (ADR-0033): `POST /jobs/download` creates one for folders or several items and a
 * plugin operation of the download role; `GET /jobs/:id/download` starts it and streams the file
 * the plugin writes, as an attachment, without a length (it is not known before the end). Nothing
 * is written to disk. The response waits for the first bytes, so a job that fails before them is
 * answered with its error; a failure later ends the response short. The browser going away
 * cancels the job.
 */
export function registerDownloadJobRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  registerRoute(app, context, routes.createDownloadJob, async ({ identity, body }) => {
    const sources: VfsPath[] = [];
    for (const dto of body.sources) {
      const path = fromPathDto(dto);
      if (!path.ok) return path;
      sources.push(path.value);
    }
    const job = await useCases.createDownloadJob.execute(identity, {
      sources,
      pluginId: body.pluginId,
      operationId: body.operationId,
    });
    return job.ok ? ok(toJobDto({ job: job.value })) : job;
  });

  app.route({
    method: "GET",
    url: `${API_PREFIX}${routes.downloadJob.path}`,
    handler: async (request, reply) => {
      reply.headers(CONTENT_SECURITY_HEADERS);
      const prepared = await prepareRequest(request, context, routes.downloadJob);
      if (!prepared.ok) return sendError(reply, prepared.error, context);
      const { identity, params } = prepared.value;
      const file = await useCases.openDownload.execute(identity, params.id as JobId);
      if (!file.ok) return sendError(reply, file.error, context);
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
