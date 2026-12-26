import type { ListPluginSettingsResponseDto, PluginSettingsPatchDto } from "@fdash-app/contracts";
import type { APIRequestContext } from "@playwright/test";

/**
 * Changes a plugin's settings as another device does, those of phones with `phone`; `null` puts a field back.
 * Every test starts with them reset (`resetPluginSettings`).
 */
export async function patchPluginSettings(
  request: APIRequestContext,
  pluginId: string,
  values: PluginSettingsPatchDto["values"],
  set?: "phone",
): Promise<void> {
  const url = `/api/v1/plugins/${pluginId}/settings`;
  const current = await request.get(url);
  if (current.status() !== 200) throw new Error(`Plugin settings not read: ${current.status()}`);
  const response = await request.patch(set === undefined ? url : `${url}?set=${set}`, {
    headers: { "x-fdash": "1", "if-match": current.headers().etag ?? "" },
    data: { values },
  });
  if (response.status() !== 200) throw new Error(`Plugin settings not changed: ${response.status()}`);
}

/** Puts the settings of every plugin back to their defaults, those for phones and the secrets included. */
export async function resetPluginSettings(request: APIRequestContext): Promise<void> {
  const answer = await request.get("/api/v1/plugins/settings");
  if (answer.status() !== 200) throw new Error(`Plugin settings not read: ${answer.status()}`);
  const { items } = (await answer.json()) as ListPluginSettingsResponseDto;
  const cleared = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, null]));
  for (const { pluginId, settings } of items) {
    const secrets = Object.keys(settings.secrets).filter((key) => settings.secrets[key] === true);
    const everywhere = [...Object.keys(settings.values), ...secrets];
    if (everywhere.length > 0) await patchPluginSettings(request, pluginId, cleared(everywhere));
    const phone = Object.keys(settings.sets.phone);
    if (phone.length > 0) await patchPluginSettings(request, pluginId, cleared(phone), "phone");
  }
}
