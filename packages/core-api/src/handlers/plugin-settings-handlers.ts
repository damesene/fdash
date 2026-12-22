import type { PluginSettingsView } from "@fdash-app/application";
import type { PluginSettingsResponseDto } from "@fdash-app/contracts";
import { ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { commandResultToDto, formSchemaToDto, formValuesToDto } from "../mapping/plugin-dto.ts";
import { pathsFromDto } from "../wire/plan-dto.ts";

type FormRoutes =
  | "getPluginSettings"
  | "updatePluginSettings"
  | "submitPluginForm"
  | "cancelPluginForm"
  | "computePluginColumn";

/**
 * Plugin forms and settings (brief 8.6, 8.8, API 5.1.0): settings read with secrets masked and
 * changed based on a revision (`null` in a change clears the field); the answer to a form a
 * command opened, which runs the plugin's command; closing a form unanswered; and the values of a
 * plugin's column for listed entries.
 */
export function pluginSettingsHandlers({ core }: HandlerContext): Pick<JsonHandlers, FormRoutes> {
  const { useCases } = core;
  return {
    getPluginSettings: async ({ identity, params }) => {
      const settings = await useCases.getPluginSettings.execute(identity, params.id);
      return settings.ok ? ok(settingsToDto(settings.value)) : settings;
    },

    updatePluginSettings: async ({ identity, params, body, baseRevision }) => {
      const set: Record<string, unknown> = {};
      const clear: string[] = [];
      for (const [key, value] of Object.entries(body.values)) {
        if (value === null) clear.push(key);
        else set[key] = value;
      }
      const updated = await useCases.updatePluginSettings.execute(
        identity,
        params.id,
        { set, clear },
        baseRevision,
      );
      return updated.ok ? ok(settingsToDto(updated.value)) : updated;
    },

    submitPluginForm: async ({ identity, params, body }) => {
      const outcome = await useCases.submitPluginForm.execute(
        identity,
        params.id,
        params.formId,
        body.values,
      );
      return outcome.ok ? ok(commandResultToDto(outcome.value)) : outcome;
    },

    computePluginColumn: async ({ identity, params, body }) => {
      const paths = pathsFromDto(body.paths);
      if (!paths.ok) return paths;
      const values = await useCases.computePluginColumn.execute(
        identity,
        params.id,
        params.columnId,
        paths.value,
      );
      return values.ok ? ok({ values: [...values.value] }) : values;
    },

    cancelPluginForm: async ({ identity, params }) => {
      const cancelled = await useCases.cancelPluginForm.execute(identity, params.id, params.formId);
      return cancelled.ok ? ok(null) : cancelled;
    },
  };
}

function settingsToDto(settings: PluginSettingsView): PluginSettingsResponseDto {
  return {
    revision: settings.revision,
    schema: formSchemaToDto(settings.schema),
    values: formValuesToDto(settings.values),
    secrets: { ...settings.secrets },
  };
}
