import type { PluginChange, PluginView } from "@fdash-app/application";
import type { PluginChangeResponseDto } from "@fdash-app/contracts";
import { ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { pathFromQuery } from "../mapping/path-query.ts";
import { commandResultToDto, pluginToDto } from "../mapping/plugin-dto.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { pathsFromDto } from "../wire/plan-dto.ts";

type PluginRoutes =
  | "listPlugins"
  | "enablePlugin"
  | "disablePlugin"
  | "invokePluginCommand"
  | "confirmPluginInstall"
  | "removePlugin"
  | "cancelPluginChange"
  | "pluginFileUrl";

/**
 * Plugin management (brief 8.4, 9): list, enable and disable without a restart, confirm, remove
 * and cancel package changes (the upload of a package is a stream route), plugin commands, and
 * capability tokens for the files plugin pages show (brief 8.7).
 */
export function pluginHandlers({ core, osPaths }: HandlerContext): Pick<JsonHandlers, PluginRoutes> {
  const { useCases } = core;
  const toDto = (plugin: PluginView) => pluginToDto(plugin, osPaths);
  const changeToDto = (change: PluginChange): PluginChangeResponseDto => ({
    plugin: toDto(change.plugin),
    effective: change.effective,
  });

  return {
    listPlugins: async ({ identity }) => {
      const listed = await useCases.listPlugins.execute(identity);
      return listed.ok
        ? ok({ plugins: listed.value.plugins.map(toDto), restartRequired: listed.value.restartRequired })
        : listed;
    },

    enablePlugin: async ({ identity, params }) => {
      const enabled = await useCases.enablePlugin.execute(identity, params.id);
      return enabled.ok ? ok(toDto(enabled.value)) : enabled;
    },

    disablePlugin: async ({ identity, params }) => {
      const disabled = await useCases.disablePlugin.execute(identity, params.id);
      return disabled.ok ? ok(toDto(disabled.value)) : disabled;
    },

    invokePluginCommand: async ({ identity, params, body }) => {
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
    },

    confirmPluginInstall: async ({ identity, params }) => {
      const confirmed = await useCases.confirmPluginInstall.execute(identity, params.token);
      return confirmed.ok ? ok(changeToDto(confirmed.value)) : confirmed;
    },

    removePlugin: async ({ identity, params, query }) => {
      const removed = await useCases.removePlugin.execute(identity, params.id, {
        deleteData: query.deleteData === "true",
      });
      return removed.ok ? ok(changeToDto(removed.value)) : removed;
    },

    cancelPluginChange: async ({ identity, params }) => {
      const cancelled = await useCases.cancelPluginChange.execute(identity, params.id);
      return cancelled.ok ? ok(null) : cancelled;
    },

    pluginFileUrl: async ({ identity, params, query }) => {
      const path = pathFromQuery(query.path);
      if (!path.ok) return path;
      const grant = await useCases.createFileUrl.execute(identity, params.id, path.value);
      return grant.ok
        ? ok({ token: grant.value.token, expiresInSeconds: grant.value.expiresInSeconds })
        : grant;
    },
  };
}
