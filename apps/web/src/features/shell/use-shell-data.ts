import type { UserSettingsDto } from "@fdash-app/contracts";
import { listedJobs, type Platform } from "@fdash-app/web-core";
import { useMemo } from "react";
import { useCoreEvents, useJobActions, useJobs } from "../jobs/use-jobs.ts";
import { useRoots } from "../panel/use-panel-view.ts";
import { useReloadOnReturn } from "../panel/use-reload-on-return.ts";
import {
  DEFAULT_SETTINGS,
  useSaveSettings,
  useSavingSettings,
  useSettings,
} from "../settings/use-settings.ts";

/**
 * What the shell shows from the core, the same in every layout: the user's settings, roots, the
 * jobs, and whether live events arrive. Defaults stand in while the settings load. Coming back to
 * the window reloads the folders shown.
 */
export function useShellData(platform: Platform) {
  useReloadOnReturn(platform);
  const settingsQuery = useSettings();
  const settings: UserSettingsDto = settingsQuery.data?.settings ?? DEFAULT_SETTINGS;
  const { jobs: knownJobs, loaded: jobsLoaded } = useJobs();
  return {
    settingsQuery,
    settings,
    save: useSaveSettings(),
    saving: useSavingSettings(),
    roots: useRoots().data ?? [],
    connected: useCoreEvents(),
    /** The jobs the user sees. */
    jobs: useMemo(() => listedJobs(knownJobs), [knownJobs]),
    /** With the tasks of plugins' pages that ended: their pages hear of them (ADR-0045). */
    knownJobs,
    jobsLoaded,
    jobActions: useJobActions(),
  };
}
