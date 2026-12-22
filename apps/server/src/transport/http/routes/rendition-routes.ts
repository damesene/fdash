import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { startStream } from "../content-response.ts";
import { type HttpContext, prepareRequest, sendApiError, sendError } from "../register-route.ts";

/** Content types of the formats a rendition comes in (ADR-0034). */
const RENDITION_TYPES = { webp: "image/webp", jpeg: "image/jpeg", png: "image/png" } as const;

/**
 * Headers of a rendition: an image readable from any origin without cookies (the token carries the
 * right to read it, like a capability URL), nothing active, and kept by the browser for a year:
 * the token names the file's size and time, the plugin's version and the size, and changes with
 * any of them or the server's signing key, so its image never changes. `private` keeps it out of
 * shared caches.
 */
const RENDITION_HEADERS = {
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "cross-origin-resource-policy": "cross-origin",
  "referrer-policy": "no-referrer",
} as const;
const RENDITION_CACHE = "private, max-age=31536000, immutable";

/**
 * `GET /fs/rendition?token=` (ADR-0034): a rendition from the cache, or made now by its plugin. A
 * client that goes away before its turn drops the render (`wanted`).
 */
export function registerRenditionRoutes(app: FastifyInstance, context: HttpContext): void {
  app.route({
    method: ["GET", "HEAD"],
    url: `${API_PREFIX}${routes.renditionContent.path}`,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      reply.headers(RENDITION_HEADERS);
      const prepared = await prepareRequest(request, context, "renditionContent");
      if (!prepared.ok) return sendApiError(reply, prepared.error);
      const rendition = await context.api.streams.renditionContent(
        prepared.value,
        () => !request.raw.destroyed && !reply.raw.destroyed,
      );
      if (!rendition.ok) {
        // A failure that will not change (no rendition for this file) may be remembered briefly.
        if (rendition.error.error.code === "UNSUPPORTED")
          reply.header("cache-control", "private, max-age=300");
        return sendApiError(reply, rendition.error);
      }
      const { info, bytes } = rendition.value;
      reply.headers({
        "content-type": RENDITION_TYPES[info.format],
        "cache-control": RENDITION_CACHE,
        "x-fdash-rendition-size": `${info.width}x${info.height}`,
      });
      if (request.method === "HEAD") return reply.send();
      const body = await startStream(bytes);
      return body.ok ? reply.send(body.value) : sendError(reply, body.error, context);
    },
  });
}
