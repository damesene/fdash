import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS } from "../content-headers.ts";
import { sendContent } from "../content-response.ts";
import { type HttpContext, prepareRequest, sendApiError } from "../register-route.ts";

/**
 * `GET /fs/content` (M1): file content is streamed, so this route is registered by hand; request
 * validation and the identity come from the core API like every other route. HEAD is its own
 * route: Fastify's automatic HEAD would read the whole file and discard it (M1-08).
 */
export function registerFileRoutes(app: FastifyInstance, context: HttpContext): void {
  app.route({
    method: ["GET", "HEAD"],
    url: `${API_PREFIX}${routes.content.path}`,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      const prepared = await prepareRequest(request, context, "content");
      if (!prepared.ok) return sendApiError(reply, prepared.error);
      const content = context.api.streams.content(prepared.value);
      if (!content.ok) return sendApiError(reply, content.error);
      return sendContent(request, reply, context, content.value.read, {
        disposition: content.value.disposition,
        headers: CONTENT_SECURITY_HEADERS,
        cacheControl: "private, no-cache",
      });
    },
  });
}
