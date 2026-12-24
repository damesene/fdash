import type { UserSettingsDto } from "@fdash-app/contracts";
import { useCoreEvents, useJobActions, useJobs } from "../jobs/use-jobs.ts";
import { useRoots } from "../panel/use-panel-view.ts";
import {
  DEFAULT_SETTINGS,
  useSaveSettings,
  useSavingSettings,
  useSettings,
} from "../settings/use-settings.ts";

/**
 * What the shell shows from the core, the same in every layout: the user's settings, roots, the
 * jobs, and whether live events arrive. Defaults stand in while the settings load.
 */
export function useShellData() {
  const settingsQuery = useSettings();
  const settings: UserSettingsDto = settingsQuery.data?.settings ?? DEFAULT_SETTINGS;
  const { jobs, loaded: jobsLoaded } = useJobs();
  return {
    settingsQuery,
    settings,
    save: useSaveSettings(),
    saving: useSavingSettings(),
    roots: useRoots().data ?? [],
    connected: useCoreEvents(),
    jobs,
    jobsLoaded,
    jobActions: useJobActions(),
  };
}
