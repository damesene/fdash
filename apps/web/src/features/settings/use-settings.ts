import { USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  effectiveValues,
  patchToSend,
  type SettingsTarget,
  type StoredUserSettings,
  settingsTargetOf,
  type UserSettingsPatch,
  withPatch,
} from "@fdash-app/web-core";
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
import { useDeviceKind } from "./device-kind-context.tsx";

export const settingsQueryKey = ["settings"] as const;
const saveSettingsKey = ["settings", "save"] as const;

/** What the UI uses until the settings are loaded (the server's defaults for a new user). */
export const DEFAULT_SETTINGS: UserSettingsDto = USER_SETTINGS_DEFAULTS;

/** The settings as the core answers them, each set by itself. */
export type StoredSettings = StoredUserSettings;

export type SettingsPatch = UserSettingsPatch;

/** The user's settings as the app uses them. */
export interface ShownSettings {
  readonly revision: number;
  /** The values that hold on this device. */
  readonly settings: UserSettingsDto;
  /** All of them by set, for a view that shows one (web-core `valuesIn`). */
  readonly stored: StoredSettings;
}

/** A change on its way, and the values it belongs to. */
interface SettingsChange {
  readonly patch: SettingsPatch;
  readonly target: SettingsTarget;
}

/**
 * The user's settings: as stored, with the changes that are still being saved
 * ({@link useSaveSettings}) on top, so a change applies at once, however slow the connection is.
 * One that could not be saved is no longer on its way, so the stored settings show again. The query
 * cache itself only ever holds what the core answered, with its revision: now, or before the app was
 * started last (`useSettingsCopy`).
 */
export function useSettings() {
  const client = useCoreClient();
  const kind = useDeviceKind();
  const saving = useMutationState({
    filters: { mutationKey: saveSettingsKey, status: "pending" },
    select: (mutation) => mutation.state.variables as SettingsChange,
  });
  return useQuery({
    queryKey: settingsQueryKey,
    queryFn: async (): Promise<StoredSettings> => callValue(client.getSettings()),
    staleTime: 60_000,
    select: useCallback(
      (answered: StoredSettings): ShownSettings => {
        const stored = saving.reduce((now, change) => withPatch(now, change.target, change.patch), answered);
        return { revision: stored.revision, settings: effectiveValues(stored, kind), stored };
      },
      [saving, kind],
    ),
  });
}

/** How a save ended: stored as asked, or stored on top of a change made elsewhere meanwhile. */
type SaveOutcome = "saved" | "mergedAfterConflict";

/** Where a save goes and what it does when it ends; each save has its own. */
interface SaveOptions {
  /** The values it belongs to: by default those of this kind of device. */
  readonly target?: SettingsTarget;
  readonly onSuccess?: (result: { readonly outcome: SaveOutcome }) => void;
  readonly onError?: (error: Error) => void;
}

export type SaveSettings = (patch: SettingsPatch, options?: SaveOptions) => void;

/**
 * Saves a settings change based on the revision last read (ADR-0019). When another device changed
 * the settings meanwhile (`CONFLICT`), the current settings are read again and the same change is
 * applied on top of them once; a second conflict is reported.
 */
export async function saveSettings(
  client: CoreClient,
  { patch, target }: SettingsChange,
  base: StoredSettings,
) {
  const send = (stored: StoredSettings) =>
    client.updateSettings({
      ...(target === "everywhere" ? {} : { query: { set: target } }),
      body: patchToSend(stored, target, patch),
      revision: stored.revision,
    });
  const first = await send(base);
  if (first.ok) return { outcome: "saved" as SaveOutcome, stored: first.value };
  if (first.error.kind !== "api" || first.error.code !== "CONFLICT") throw new CoreCallError(first.error);
  const second = await callValue(send(await callValue(client.getSettings())));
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
  const own = settingsTargetOf(useDeviceKind());
  const { mutateAsync } = useMutation({
    mutationKey: saveSettingsKey,
    scope: { id: "settings" },
    mutationFn: async (change: SettingsChange) => {
      const known = queryClient.getQueryState<StoredSettings>(settingsQueryKey);
      // A copy from the last start may be of any age: the change is based on what the core has now.
      const base =
        known?.data === undefined || known.dataUpdatedAt === 0
          ? await callValue(client.getSettings())
          : known.data;
      return saveSettings(client, change, base);
    },
    onSuccess: ({ stored }) => queryClient.setQueryData(settingsQueryKey, stored),
  });
  return useCallback(
    (patch, { target = own, onSuccess, onError } = {}) => {
      mutateAsync({ patch, target }).then(onSuccess, (error: Error) => onError?.(error));
    },
    [mutateAsync, own],
  );
}
