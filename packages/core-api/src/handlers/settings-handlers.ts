import { ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toSettingsPatch, toSettingsResponse } from "../mapping/settings-dto.ts";

/** Personal settings (brief 13): read, and change a subset based on a revision. */
export function settingsHandlers({
  core,
}: HandlerContext): Pick<JsonHandlers, "getSettings" | "updateSettings"> {
  const { useCases } = core;
  return {
    getSettings: async ({ identity }) => {
      const settings = await useCases.getSettings.execute(identity);
      return settings.ok ? ok(toSettingsResponse(settings.value)) : settings;
    },

    updateSettings: async ({ identity, body, baseRevision }) => {
      const patch = toSettingsPatch(body);
      if (!patch.ok) return patch;
      const updated = await useCases.updateSettings.execute(identity, patch.value, baseRevision);
      return updated.ok ? ok(toSettingsResponse(updated.value)) : updated;
    },
  };
}
