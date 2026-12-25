import type { UserSettingsDto } from "@fdash-app/contracts";
import { listedJobs, type Platform } from "@fdash-app/web-core";
import { useMemo } from "react";
import { useCoreEvents, useJobActions, useJobs } from "../jobs/use-jobs.ts";
import { useRoots } from "../panel/use-panel-view.ts";
import { useReloadOnReturn } from "../panel/use-reload-on-return.ts";
import { useRememberedTheme } from "../settings/use-remembered-theme.ts";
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
  useRememberedTheme(platform, settingsQuery.data?.settings);
  const { jobs, loaded: jobsLoaded, updatedAt } = useJobs();
  return {
    settingsQuery,
    settings,
    save: useSaveSettings(),
    saving: useSavingSettings(),
    roots: useRoots().data ?? [],
    connected: useCoreEvents(),
    /** The jobs the user sees. */
    jobs: useMemo(() => listedJobs(jobs), [jobs]),
    /**
     * With the tasks of plugins' pages that ended: their pages hear of them (ADR-0045). A new array for every list
     * that came, also one that says the same: a page's job missing from it is asked for (`FrameJobs`).
     */
    // biome-ignore lint/correctness/useExhaustiveDependencies: `updatedAt` says that a list came
    knownJobs: useMemo(() => [...jobs], [jobs, updatedAt]),
    jobsLoaded,
    jobActions: useJobActions(),
  };
}
