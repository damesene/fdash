import type { PluginCommandOutcome, PluginView, StagedPluginPackage } from "@fdash-app/application";
import type {
  FormSchema as FormSchemaDto,
  FormValuesDto,
  PluginCommandResultDto,
  PluginDto,
  StagedPluginDto,
} from "@fdash-app/contracts";
import type { FormSchema, FormValues } from "@fdash-app/domain";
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
    case "form":
      return {
        type: "form",
        form: {
          id: outcome.form.id,
          title: outcome.form.title,
          schema: formSchemaToDto(outcome.form.schema),
          values: formValuesToDto(outcome.form.values),
        },
      };
  }
}

/** A form schema of the domain, as the wire carries it (the same shape, without `readonly`). */
export function formSchemaToDto(schema: FormSchema): FormSchemaDto {
  return schema as FormSchemaDto;
}

/** Form values, lists copied. */
export function formValuesToDto(values: FormValues): FormValuesDto {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, typeof value === "object" ? [...value] : value]),
  );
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
          fileTypes: plugin.fileTypes.map(({ content, ...type }) => ({
            ...type,
            extensions: [...type.extensions],
            mimeTypes: [...type.mimeTypes],
            ...(content.length === 0
              ? {}
              : {
                  content: content.map((rule) => ({
                    priority: rule.priority,
                    ...(rule.magic === undefined ? {} : { magic: rule.magic.map((part) => ({ ...part })) }),
                    ...(rule.text === undefined ? {} : { text: rule.text }),
                  })),
                }),
          })),
        }),
    ...(plugin.downloads.length === 0
      ? {}
      : { downloads: plugin.downloads.map((download) => ({ ...download })) }),
    ...(plugin.settings === undefined ? {} : { hasSettings: true }),
    ...(plugin.columns.length === 0
      ? {}
      : {
          columns: plugin.columns.map((column) => ({
            id: column.id,
            title: column.title,
            type: column.type,
          })),
        }),
    ...(plugin.vfsProviders.length === 0
      ? {}
      : {
          vfsProviders: plugin.vfsProviders.map((provider) => ({
            ...provider,
            extensions: [...provider.extensions],
          })),
        }),
    ...(plugin.renditions.length === 0
      ? {}
      : {
          renditions: plugin.renditions.map((rendition) => ({
            id: rendition.id,
            fileTypes: [...rendition.fileTypes],
            extensions: [...rendition.extensions],
          })),
        }),
    ...(plugin.capabilities.length === 0 ? {} : { capabilities: [...plugin.capabilities] }),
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
