import { decodeSettingsCopy, encodeSettingsCopy, type SettingsCopyStore } from "@fdash-app/web-core";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { type StoredSettings, settingsQueryKey } from "./use-settings.ts";

/** Puts this device's copy of the settings where the core's answer will be; as old as can be, so that is asked for. */
export function startWithSettingsCopy(queryClient: QueryClient, copy: Pick<SettingsCopyStore, "load">): void {
  const stored = decodeSettingsCopy(copy.load());
  if (stored !== undefined) queryClient.setQueryData(settingsQueryKey, stored, { updatedAt: 0 });
}

/** Keeps the copy of the settings as the core answered them last, for the first paint of the next start. */
export function useSettingsCopy(queryClient: QueryClient, copy: SettingsCopyStore | undefined): void {
  useEffect(() => {
    if (copy === undefined) return undefined;
    let kept: StoredSettings | undefined;
    const keep = () => {
      const state = queryClient.getQueryState<StoredSettings>(settingsQueryKey);
      if (state?.data === undefined || state.dataUpdatedAt === 0 || state.data === kept) return;
      kept = state.data;
      copy.save(encodeSettingsCopy(kept));
    };
    keep();
    return queryClient.getQueryCache().subscribe(({ type, query }) => {
      const [first] = query.queryKey as readonly unknown[];
      if (type === "updated" && first === settingsQueryKey[0]) keep();
    });
  }, [queryClient, copy]);
}
