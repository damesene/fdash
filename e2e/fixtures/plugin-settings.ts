import type { PluginSettingsPatchDto } from "@fdash-app/contracts";
import type { APIRequestContext } from "@playwright/test";

/**
 * Changes a plugin's settings as another device does, those of phones with `phone`; `null` puts a field back.
 * A spec that uses it puts back what it changed.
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
