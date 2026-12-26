import type { TabJobs } from "@fdash-app/web-core";
import { useMemo, useSyncExternalStore } from "react";
import type { useShellData } from "../shell/use-shell-data.ts";

/** The jobs of the tab in a window of its own; all others are the app's window's to show. */
export function useDetachedJobs(tabJobs: TabJobs, { jobs }: Pick<ReturnType<typeof useShellData>, "jobs">) {
  const own = useSyncExternalStore(tabJobs.subscribe, tabJobs.all);
  return useMemo(() => jobs.filter(({ id }) => own.has(id)), [jobs, own]);
}
