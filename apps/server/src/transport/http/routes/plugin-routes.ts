import type { PluginCommandOutcome, PluginView } from "@fdash/application";
import { type PluginCommandResultDto, type PluginDto, routes } from "@fdash/contracts";
import { fromPathDto, pathsFromDto, planToDto, toPathDto } from "@fdash/core-api/wire";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toApiError } from "../error-mapping.ts";
import { toJobDto } from "../mappers.ts";
import { type HttpContext, registerRoute } from "../register-route.ts";

/** Plugin management (brief 9): list, enable and disable without a restart; plugin commands. */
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

  registerRoute(app, context, routes.invokePluginCommand, async ({ identity, params, body }) => {
    const selection = pathsFromDto(body.selection);
    if (!selection.ok) return selection;
    const cwd = body.cwd === undefined ? undefined : fromPathDto(body.cwd);
    if (cwd !== undefined && !cwd.ok) return cwd;
    const outcome = await useCases.invokePluginCommand.execute(identity, params.id, params.commandId, {
      selection: selection.value,
      ...(cwd === undefined ? {} : { cwd: cwd.value }),
      layout: body.layout,
      pointer: body.pointer,
    });
    return outcome.ok ? ok(commandResultToDto(outcome.value)) : outcome;
  });
}

function commandResultToDto(outcome: PluginCommandOutcome): PluginCommandResultDto {
  switch (outcome.type) {
    case "none":
      return { type: "none" };
    case "message":
      return { type: "message", level: outcome.level, text: outcome.text };
    case "task":
      return { type: "task", job: toJobDto(outcome.job) };
    case "plan":
      return { type: "plan", plan: planToDto(outcome.plan.plan, outcome.plan.expiresAt) };
    case "openPath":
      return { type: "openPath", path: toPathDto(outcome.path) };
    case "draft":
      return { type: "draft", job: toJobDto(outcome.job) };
  }
}

/** A plugin as `GET /plugins` and the package routes answer it. */
export function pluginToDto(plugin: PluginView, context: HttpContext): PluginDto {
  return {
    id: plugin.id,
    name: plugin.name,
    ...(plugin.description === undefined ? {} : { description: plugin.description }),
    version: plugin.version,
    source: plugin.source,
    status: plugin.status,
    ...(plugin.reason === undefined ? {} : { reason: plugin.reason }),
    permissions: { fs: plugin.permissions.fs, network: [...plugin.permissions.network] },
    commands: plugin.commands.map((command) => ({
      id: command.id,
      title: command.title,
      placements: [...command.placements],
      ...(command.when === undefined ? {} : { when: command.when }),
      keys: [...command.keys],
      ...(command.iconSvg === undefined ? {} : { iconSvg: command.iconSvg }),
      ...(command.variants.length === 0
        ? {}
        : { variants: command.variants.map((variant) => ({ ...variant })) }),
      ...(command.category === undefined ? {} : { category: command.category }),
    })),
    ...(plugin.categories.length === 0
      ? {}
      : { categories: plugin.categories.map((category) => ({ ...category })) }),
    ...(plugin.viewers.length === 0
      ? {}
      : {
          viewers: plugin.viewers.map((viewer) => ({
            ...viewer,
            fileTypes: [...viewer.fileTypes],
            extensions: [...viewer.extensions],
            mimeTypes: [...viewer.mimeTypes],
          })),
        }),
    ...(plugin.fileTypes.length === 0
      ? {}
      : {
          fileTypes: plugin.fileTypes.map((type) => ({
            ...type,
            extensions: [...type.extensions],
            mimeTypes: [...type.mimeTypes],
          })),
        }),
    ...(plugin.downloads.length === 0
      ? {}
      : { downloads: plugin.downloads.map((download) => ({ ...download })) }),
    ...(plugin.pending === undefined ? {} : { pending: plugin.pending }),
    ...(plugin.pendingError === undefined
      ? {}
      : { pendingError: toApiError(plugin.pendingError, context.osPaths).error }),
  };
}
