import type { UserSettingsDto } from "@fdash-app/contracts";
import type { TabDefaults } from "@fdash-app/web-core";
import { useEffect, useMemo } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/**
 * Tabs follow the user's view defaults: the first tabs exist before the settings load (M2-01), and
 * a saved change reaches open tabs too (M2-26); a field changed in a tab stays (M2-27). The store
 * remembers the defaults its tabs follow, so tabs restored after a reload keep following them.
 * Returns the defaults new tabs start with.
 */
export function useTabDefaultsSync(
  store: WorkspaceStore,
  settings: UserSettingsDto,
  loaded: boolean,
): TabDefaults {
  const tabDefaults: TabDefaults = useMemo(
    () => ({
      sort: settings.defaultSort,
      viewMode: settings.defaultViewMode,
      showHidden: settings.showHidden,
    }),
    [settings.defaultSort, settings.defaultViewMode, settings.showHidden],
  );
  useEffect(() => {
    if (!loaded || store.tabDefaults === tabDefaults) return;
    const previous = store.tabDefaults;
    // Set first: the workspace stored on this change names the defaults the tabs now follow.
    store.tabDefaults = tabDefaults;
    store.dispatch({ type: "applyTabDefaults", previous, next: tabDefaults });
  }, [loaded, store, tabDefaults]);
  return tabDefaults;
}
