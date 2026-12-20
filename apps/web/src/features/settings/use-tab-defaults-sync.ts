import type { UserSettingsDto } from "@fdash/contracts";
import { DEFAULT_TAB_DEFAULTS, type TabDefaults } from "@fdash/web-core";
import { useEffect, useMemo, useRef } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/**
 * Tabs follow the user's view defaults: the first tabs exist before the settings load (M2-01), and
 * a saved change reaches open tabs too (M2-26); a field changed in a tab stays (M2-27). Returns the
 * defaults new tabs start with.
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
  const applied = useRef<TabDefaults>(DEFAULT_TAB_DEFAULTS);
  useEffect(() => {
    if (!loaded || applied.current === tabDefaults) return;
    store.dispatch({ type: "applyTabDefaults", previous: applied.current, next: tabDefaults });
    applied.current = tabDefaults;
  }, [loaded, store, tabDefaults]);
  return tabDefaults;
}
