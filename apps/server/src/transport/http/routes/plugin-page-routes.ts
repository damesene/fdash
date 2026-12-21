import { API_PREFIX, routes } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { sendContent, startStream } from "../content-response.ts";
import {
  CAPABILITY_CONTENT_HEADERS,
  CAPABILITY_PREFLIGHT_HEADERS,
  PLUGIN_ASSET_CACHE,
  PLUGIN_ASSET_HEADERS,
  pluginAssetType,
} from "../plugin-page-headers.ts";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";
import { pathFromQuery } from "./file-routes.ts";

/**
 * Plugin pages (brief 8.7, M5 L5): the files of their pages, capability tokens for the files they
 * show, and the content those tokens read. Streamed routes are registered by hand with the same
 * contract validation as every other route; HEAD is its own route (M1-08).
 */
export function registerPluginPageRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  app.route({
    method: ["GET", "HEAD"],
    url: `${API_PREFIX}${routes.pluginAsset.path}`,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      reply.headers(PLUGIN_ASSET_HEADERS);
      const prepared = await prepareRequest(request, context, routes.pluginAsset);
      if (!prepared.ok) return sendError(reply, prepared.error, context);
      const { identity, params } = prepared.value;
      const file = params["*"];
      const asset = await useCases.readPluginAsset.execute(identity, params.id, params.version, file);
      if (!asset.ok) return sendError(reply, asset.error, context);
      reply.headers({
        "content-type": pluginAssetType(file),
        "content-length": String(asset.value.size),
        "cache-control": PLUGIN_ASSET_CACHE,
      });
      if (request.method === "HEAD") return reply.send();
      const body = await startStream(asset.value.data);
      return body.ok ? reply.send(body.value) : sendError(reply, body.error, context);
    },
  });

  registerRoute(app, context, routes.pluginFileUrl, async ({ identity, params, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const grant = await useCases.createFileUrl.execute(identity, params.id, path.value);
    return grant.ok
      ? ok({ token: grant.value.token, expiresInSeconds: grant.value.expiresInSeconds })
      : grant;
  });

  const capabilityUrl = `${API_PREFIX}${routes.capabilityContent.path}`;
  app.route({
    method: ["GET", "HEAD"],
    url: capabilityUrl,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      const prepared = await prepareRequest(request, context, routes.capabilityContent);
      if (!prepared.ok) {
        reply.headers(CAPABILITY_CONTENT_HEADERS);
        return sendError(reply, prepared.error, context);
      }
      const { token } = prepared.value.query;
      return sendContent(
        request,
        reply,
        context,
        (pick) => useCases.readContentByCapability.execute(token, pick),
        {
          disposition: "inline",
          headers: CAPABILITY_CONTENT_HEADERS,
          cacheControl: "private, no-cache",
        },
      );
    },
  });
  // A page that reads a file in parts sends `Range`; a browser may ask first (CORS preflight).
  app.route({
    method: "OPTIONS",
    url: capabilityUrl,
    handler: (_request, reply) => reply.code(204).headers(CAPABILITY_PREFLIGHT_HEADERS).send(),
  });
}
