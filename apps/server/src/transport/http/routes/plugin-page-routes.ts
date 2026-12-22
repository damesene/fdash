import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { sendContent, startStream } from "../content-response.ts";
import {
  CAPABILITY_CONTENT_HEADERS,
  CAPABILITY_PREFLIGHT_HEADERS,
  PLUGIN_ASSET_CACHE,
  PLUGIN_ASSET_HEADERS,
  pluginAssetType,
} from "../plugin-page-headers.ts";
import { type HttpContext, prepareRequest, sendApiError, sendError } from "../register-route.ts";

/**
 * Plugin pages (brief 8.7, M5 L5): the files of their pages and the content capability tokens read
 * (the tokens themselves come from the JSON route `GET /plugins/:id/file-url`). Streamed routes are
 * registered by hand with the same contract validation as every other route; HEAD is its own route
 * (M1-08).
 */
export function registerPluginPageRoutes(app: FastifyInstance, context: HttpContext): void {
  app.route({
    method: ["GET", "HEAD"],
    url: `${API_PREFIX}${routes.pluginAsset.path}`,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      reply.headers(PLUGIN_ASSET_HEADERS);
      const prepared = await prepareRequest(request, context, "pluginAsset");
      if (!prepared.ok) return sendApiError(reply, prepared.error);
      const asset = await context.api.streams.pluginAsset(prepared.value);
      if (!asset.ok) return sendApiError(reply, asset.error);
      reply.headers({
        "content-type": pluginAssetType(asset.value.file),
        "content-length": String(asset.value.size),
        "cache-control": PLUGIN_ASSET_CACHE,
      });
      if (request.method === "HEAD") return reply.send();
      const body = await startStream(asset.value.data);
      return body.ok ? reply.send(body.value) : sendError(reply, body.error, context);
    },
  });

  const capabilityUrl = `${API_PREFIX}${routes.capabilityContent.path}`;
  app.route({
    method: ["GET", "HEAD"],
    url: capabilityUrl,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      const prepared = await prepareRequest(request, context, "capabilityContent");
      if (!prepared.ok) {
        reply.headers(CAPABILITY_CONTENT_HEADERS);
        return sendApiError(reply, prepared.error);
      }
      return sendContent(request, reply, context, context.api.streams.capabilityContent(prepared.value), {
        disposition: "inline",
        headers: CAPABILITY_CONTENT_HEADERS,
        cacheControl: "private, no-cache",
      });
    },
  });
  // A page that reads a file in parts sends `Range`; a browser may ask first (CORS preflight).
  app.route({
    method: "OPTIONS",
    url: capabilityUrl,
    handler: (_request, reply) => reply.code(204).headers(CAPABILITY_PREFLIGHT_HEADERS).send(),
  });
}
