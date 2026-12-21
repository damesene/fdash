import type { UserSettingsDto } from "@fdash/contracts";
import { useCoreEvents, useJobActions, useJobs } from "../jobs/use-jobs.ts";
import { useRoots } from "../panel/use-panel-view.ts";
import { DEFAULT_SETTINGS, useSaveSettings, useSettings } from "../settings/use-settings.ts";
import { useBookmarks, useTabSets, useUserDataActions } from "../user-data/use-user-data.ts";

/**
 * What the shell shows from the core, the same in every layout: the user's settings, roots,
 * bookmarks and tab sets, the jobs, and whether live events arrive. Defaults stand in while the
 * settings load. `newId` names new tab sets (`Platform.newId`).
 */
export function useShellData(newId: () => string) {
  const settingsQuery = useSettings();
  const settings: UserSettingsDto = settingsQuery.data?.settings ?? DEFAULT_SETTINGS;
  const { jobs, loaded: jobsLoaded } = useJobs();
  return {
    settingsQuery,
    settings,
    save: useSaveSettings(),
    roots: useRoots().data ?? [],
    tabSets: useTabSets(),
    bookmarks: useBookmarks(),
    userData: useUserDataActions(newId),
    connected: useCoreEvents(),
    jobs,
    jobsLoaded,
    jobActions: useJobActions(),
  };
}
