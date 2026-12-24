import type { RouteBody, routes, UserSettingsDto, VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { CoreCallError, callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";

export const settingsQueryKey = ["settings"] as const;
const saveSettingsKey = ["settings", "save"] as const;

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

export type SettingsPatch = RouteBody<typeof routes.updateSettings>;

/** The settings as `patch` leaves them, as the core will answer; `homeFolder: null` removes the home. */
function withPatch(settings: UserSettingsDto, patch: SettingsPatch): UserSettingsDto {
  const { homeFolder, ...others } = { ...settings, ...patch } as Omit<UserSettingsDto, "homeFolder"> & {
    readonly homeFolder?: VfsPathDto | null;
  };
  return homeFolder === undefined || homeFolder === null ? others : { ...others, homeFolder };
}

/**
 * The user's settings: as stored, with the changes that are still being saved
 * ({@link useSaveSettings}) on top, so a change applies at once, however slow the connection is.
 * One that could not be saved is no longer on its way, so the stored settings show again. The query
 * cache itself only ever holds what the core answered, with its revision.
 */
export function useSettings() {
  const client = useCoreClient();
  const saving = useMutationState({
    filters: { mutationKey: saveSettingsKey, status: "pending" },
    select: (mutation) => mutation.state.variables as SettingsPatch,
  });
  return useQuery({
    queryKey: settingsQueryKey,
    queryFn: async (): Promise<StoredSettings> => callValue(client.getSettings()),
    staleTime: 60_000,
    select: useCallback(
      (stored: StoredSettings): StoredSettings => ({
        ...stored,
        settings: saving.reduce(withPatch, stored.settings),
      }),
      [saving],
    ),
  });
}

/** How a save ended: stored as asked, or stored on top of a change made elsewhere meanwhile. */
type SaveOutcome = "saved" | "mergedAfterConflict";

/** What a save does when it ends; each save has its own. */
interface SaveCallbacks {
  readonly onSuccess?: (result: { readonly outcome: SaveOutcome }) => void;
  readonly onError?: (error: Error) => void;
}

export type SaveSettings = (patch: SettingsPatch, callbacks?: SaveCallbacks) => void;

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

/** Whether a settings change is still being saved. */
export function useSavingSettings(): boolean {
  return useIsMutating({ mutationKey: saveSettingsKey }) > 0;
}

/**
 * Saves settings changes one after another, so each is based on the revision the one before it left
 * and the last one made is the one kept. {@link useSettings} shows them meanwhile.
 *
 * Every save tells its own end. The callbacks of TanStack Query's `mutate` would not: it calls only
 * those of the last one, so a save followed at once by another could fail without a word.
 */
export function useSaveSettings(): SaveSettings {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation({
    mutationKey: saveSettingsKey,
    scope: { id: "settings" },
    mutationFn: async (patch: SettingsPatch) => {
      const current =
        queryClient.getQueryData<StoredSettings>(settingsQueryKey) ?? (await callValue(client.getSettings()));
      return saveSettings(client, patch, current.revision);
    },
    onSuccess: ({ stored }) => queryClient.setQueryData(settingsQueryKey, stored),
  });
  return useCallback(
    (patch, { onSuccess, onError } = {}) => {
      mutateAsync(patch).then(onSuccess, (error: Error) => onError?.(error));
    },
    [mutateAsync],
  );
}
