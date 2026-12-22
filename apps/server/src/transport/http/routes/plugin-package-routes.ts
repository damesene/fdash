import type { Readable } from "node:stream";
import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { FastifyInstance } from "fastify";
import { drainAtMost } from "../drain-body.ts";
import { type HttpContext, prepareRequest, sendApiError } from "../register-route.ts";

/** What is read of a refused package's body to keep its connection; more closes it (M5-25). */
const REFUSED_BODY_DRAIN_BYTES = 1024 * 1024;

/**
 * `POST /plugins` (brief 8.4, OQ-4, API 4.2.0): takes a plugin package as the raw request body in
 * its own Fastify scope (like `PUT /fs/upload`, F-19); the core API stages it and answers what it
 * asks for. Confirming, removing and cancelling are JSON routes.
 */
export function registerPluginPackageRoutes(app: FastifyInstance, context: HttpContext): void {
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.installPlugin.method,
      url: `${API_PREFIX}${routes.installPlugin.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, "installPlugin");
        if (!prepared.ok) return sendApiError(reply, prepared.error);
        const body = request.body as Readable | undefined;
        const length = Number(request.headers["content-length"]);
        const staged = await context.api.streams.installPlugin(
          prepared.value,
          body,
          Number.isSafeInteger(length) && length >= 0 ? length : undefined,
        );
        // A refused package may leave its body unread; drain a little of it so the connection is
        // reusable, never all of it.
        if (body !== undefined) drainAtMost(body, REFUSED_BODY_DRAIN_BYTES);
        if (!staged.ok) return sendApiError(reply, staged.error);
        return reply.code(200).send(staged.value);
      },
    });
  });
}
