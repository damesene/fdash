import type { PluginCommandOutcome, PluginView, StagedPluginPackage } from "@fdash-app/application";
import type { PluginCommandResultDto, PluginDto, StagedPluginDto } from "@fdash-app/contracts";
import { toPathDto } from "../wire/path-dto.ts";
import { planToDto } from "../wire/plan-dto.ts";
import { toApiError } from "./api-error.ts";
import { toJobDto } from "./dto-mappers.ts";

/** Plugins, their command outcomes and staged packages as clients see them (brief 8, 9). */

/** What a plugin command did, as `POST /plugins/:id/commands/:commandId` answers it. */
export function commandResultToDto(outcome: PluginCommandOutcome): PluginCommandResultDto {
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
export function pluginToDto(plugin: PluginView, osPaths: readonly string[]): PluginDto {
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
      : { pendingError: toApiError(plugin.pendingError, osPaths).error }),
  };
}

/** A staged package and the permissions it asks for (OQ-4). */
export function stagedToDto(staged: StagedPluginPackage): StagedPluginDto {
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
