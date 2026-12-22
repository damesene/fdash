import type { Readable } from "node:stream";
import type { PluginChange, StagedPluginPackage } from "@fdash/application";
import { API_PREFIX, type PluginChangeResponseDto, routes, type StagedPluginDto } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";
import { pluginToDto } from "./plugin-routes.ts";

/**
 * Installing, upgrading and removing plugins (brief 8.4, OQ-4, API 4.2.0): `POST /plugins` takes
 * the package as the raw request body in its own Fastify scope (like `PUT /fs/upload`, F-19),
 * stages it and answers what it asks for; the other routes are JSON routes.
 */
export function registerPluginPackageRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.installPlugin.method,
      url: `${API_PREFIX}${routes.installPlugin.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, routes.installPlugin);
        if (!prepared.ok) return sendError(reply, prepared.error, context);
        const { identity, query } = prepared.value;
        const body = request.body as Readable | undefined;
        const length = Number(request.headers["content-length"]);
        const staged = await useCases.stagePluginInstall.execute(identity, {
          fileName: query.name,
          ...(Number.isSafeInteger(length) && length >= 0 ? { sizeBytes: length } : {}),
          data: body ?? emptyBody(),
        });
        // A refused package may leave its body unread; drain it so the connection is reusable.
        body?.resume();
        if (!staged.ok) return sendError(reply, staged.error, context);
        return reply.code(200).send(routes.installPlugin.response.parse(stagedToDto(staged.value)));
      },
    });
  });

  const changeToDto = (change: PluginChange): PluginChangeResponseDto => ({
    plugin: pluginToDto(change.plugin, context),
    effective: change.effective,
  });

  registerRoute(app, context, routes.confirmPluginInstall, async ({ identity, params }) => {
    const confirmed = await useCases.confirmPluginInstall.execute(identity, params.token);
    return confirmed.ok ? ok(changeToDto(confirmed.value)) : confirmed;
  });

  registerRoute(app, context, routes.removePlugin, async ({ identity, params, query }) => {
    const removed = await useCases.removePlugin.execute(identity, params.id, {
      deleteData: query.deleteData === "true",
    });
    return removed.ok ? ok(changeToDto(removed.value)) : removed;
  });

  registerRoute(app, context, routes.cancelPluginChange, async ({ identity, params }) => {
    const cancelled = await useCases.cancelPluginChange.execute(identity, params.id);
    return cancelled.ok ? ok(null) : cancelled;
  });
}

function stagedToDto(staged: StagedPluginPackage): StagedPluginDto {
  return {
    token: staged.token,
    plugin: {
      id: staged.pluginId,
      name: staged.name,
      ...(staged.description === undefined ? {} : { description: staged.description }),
      version: staged.version,
      permissions: { fs: staged.permissions.fs, network: [...staged.permissions.network] },
    },
    ...(staged.upgradeFrom === undefined ? {} : { upgradeFrom: staged.upgradeFrom }),
    expiresAt: staged.expiresAt,
  };
}

async function* emptyBody(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array(0);
}
