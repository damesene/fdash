import type { PluginView } from "@fdash/application";
import { type PluginDto, routes } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toApiError } from "../error-mapping.ts";
import { type HttpContext, registerRoute } from "../register-route.ts";

/** Plugin management (brief 9): list, enable and disable without a restart. */
export function registerPluginRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;
  const toDto = (plugin: PluginView) => pluginToDto(plugin, context);

  registerRoute(app, context, routes.listPlugins, async ({ identity }) => {
    const listed = await useCases.listPlugins.execute(identity);
    return listed.ok
      ? ok({ plugins: listed.value.plugins.map(toDto), restartRequired: listed.value.restartRequired })
      : listed;
  });

  registerRoute(app, context, routes.enablePlugin, async ({ identity, params }) => {
    const enabled = await useCases.enablePlugin.execute(identity, params.id);
    return enabled.ok ? ok(toDto(enabled.value)) : enabled;
  });

  registerRoute(app, context, routes.disablePlugin, async ({ identity, params }) => {
    const disabled = await useCases.disablePlugin.execute(identity, params.id);
    return disabled.ok ? ok(toDto(disabled.value)) : disabled;
  });
}

function pluginToDto(plugin: PluginView, context: HttpContext): PluginDto {
  return {
    id: plugin.id,
    name: plugin.name,
    ...(plugin.description === undefined ? {} : { description: plugin.description }),
    version: plugin.version,
    source: plugin.source,
    status: plugin.status,
    ...(plugin.reason === undefined ? {} : { reason: plugin.reason }),
    permissions: { fs: plugin.permissions.fs, network: [...plugin.permissions.network] },
    ...(plugin.pending === undefined ? {} : { pending: plugin.pending }),
    ...(plugin.pendingError === undefined
      ? {}
      : { pendingError: toApiError(plugin.pendingError, context.osPaths).error }),
  };
}
