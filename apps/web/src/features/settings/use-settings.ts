import type { RouteBody, routes, UserSettingsDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CoreCallError, callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";

export const settingsQueryKey = ["settings"] as const;

/** What the UI uses until the settings are loaded (the server's defaults for a new user). */
export const DEFAULT_SETTINGS: UserSettingsDto = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
};

export interface StoredSettings {
  readonly revision: number;
  readonly settings: UserSettingsDto;
}

export function useSettings() {
  const client = useCoreClient();
  return useQuery({
    queryKey: settingsQueryKey,
    queryFn: async (): Promise<StoredSettings> => callValue(client.getSettings()),
    staleTime: 60_000,
  });
}

export type SettingsPatch = RouteBody<typeof routes.updateSettings>;

/** How a save ended: stored as asked, or stored on top of a change made elsewhere meanwhile. */
type SaveOutcome = "saved" | "mergedAfterConflict";

/**
 * Saves a settings change based on the revision last read (ADR-0019). When another device changed
 * the settings meanwhile (`CONFLICT`), the current settings are read again and the same change is
 * applied on top of them once; a second conflict is reported.
 */
export async function saveSettings(client: CoreClient, patch: SettingsPatch, baseRevision: number) {
  const first = await client.updateSettings({ body: patch, revision: baseRevision });
  if (first.ok) return { outcome: "saved" as SaveOutcome, stored: first.value };
  if (first.error.kind !== "api" || first.error.code !== "CONFLICT") throw new CoreCallError(first.error);
  const current = await callValue(client.getSettings());
  const second = await callValue(client.updateSettings({ body: patch, revision: current.revision }));
  return { outcome: "mergedAfterConflict" as SaveOutcome, stored: second };
}

export function useSaveSettings() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: SettingsPatch) => {
      const current =
        queryClient.getQueryData<StoredSettings>(settingsQueryKey) ?? (await callValue(client.getSettings()));
      return saveSettings(client, patch, current.revision);
    },
    onSuccess: ({ stored }) => queryClient.setQueryData(settingsQueryKey, stored),
  });
}
