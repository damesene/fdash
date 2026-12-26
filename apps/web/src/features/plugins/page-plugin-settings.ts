import type { FormValuesDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  type ClientResult,
  type CoreClient,
  type DeviceKind,
  type FrameCallResult,
  type FrameCalls,
  pageSettings,
  pageSettingsProblem,
  settingsSetOf,
} from "@fdash-app/web-core";
import type { QueryClient } from "@tanstack/react-query";
import { CoreCallError } from "../core-call.ts";
import { newestAnswer } from "../newest-answer.ts";
import { frameAnswer } from "../viewers/frame-answer.ts";
import { pluginSettingsKey, pluginSettingsQuery } from "./plugin-settings-query.ts";

export interface PagePluginSettingsDeps {
  readonly client: CoreClient;
  readonly queryClient: QueryClient;
  readonly pluginId: string;
  /** The kind of this device now: whose values a page gets and changes (ADR-0053). */
  readonly device: () => DeviceKind;
}

/**
 * The settings calls of a plugin's page (`settings.get`, `settings.set`). A change goes to the values of this kind
 * of device with the revision known here; when that is old, they are read again and it is tried once more (ADR-0052).
 * The answer goes to the query cache, from where the plugin's other open pages hear of it.
 */
export function pagePluginSettings(
  deps: PagePluginSettingsDeps,
): Pick<FrameCalls, "settings" | "saveSettings"> {
  const { client, queryClient, pluginId } = deps;
  const key = pluginSettingsKey(pluginId);
  const answer = (read: ClientResult<PluginSettingsResponseDto>): FrameCallResult =>
    read.ok ? { ok: true, value: pageSettings(read.value, deps.device()) } : frameAnswer(read);

  const save = async (values: FormValuesDto): Promise<FrameCallResult> => {
    const read = () => client.getPluginSettings({ params: { id: pluginId } });
    const known = queryClient.getQueryData<PluginSettingsResponseDto>(key);
    const stored = known === undefined ? await read() : ({ ok: true, value: known } as const);
    const saved = await saveOn(stored, values);
    const isOld = !saved.ok && saved.error.code === "CONFLICT";
    return isOld ? saveOn(await read(), values) : saved;
  };
  const saveOn = async (
    stored: ClientResult<PluginSettingsResponseDto>,
    values: FormValuesDto,
  ): Promise<FrameCallResult> => {
    if (!stored.ok) return frameAnswer(stored);
    const problem = pageSettingsProblem(stored.value, values);
    if (problem !== undefined) return { ok: false, error: { code: "VALIDATION_ERROR", message: problem } };
    const set = settingsSetOf(deps.device());
    const newest = newestAnswer<PluginSettingsResponseDto>(queryClient, key);
    const saved = await client.updatePluginSettings({
      params: { id: pluginId },
      query: set === undefined ? {} : { set },
      body: { values },
      revision: stored.value.revision,
    });
    if (saved.ok) queryClient.setQueryData(key, newest(saved.value));
    return answer(saved);
  };

  /** One change after the other: each is based on what the one before it left. */
  let last: Promise<unknown> = Promise.resolve();
  return {
    settings: async () => answer(await fetched(queryClient, client, pluginId)),
    saveSettings: (values) => {
      const saved = last.then(() => save(values));
      last = saved.catch(() => undefined);
      return saved;
    },
  };
}

/** Reads the settings through the query cache, so a page that starts shares the request of the page's tab. */
async function fetched(
  queryClient: QueryClient,
  client: CoreClient,
  pluginId: string,
): Promise<ClientResult<PluginSettingsResponseDto>> {
  try {
    return { ok: true, value: await queryClient.fetchQuery(pluginSettingsQuery(client, pluginId)) };
  } catch (error) {
    if (error instanceof CoreCallError) return { ok: false, error: error.error };
    throw error;
  }
}
