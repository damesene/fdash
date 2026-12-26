import type { OpenDialogs, TabJobs } from "@fdash-app/web-core";
import { useCallback } from "react";

/** A question of a tab's job is a dialog of the tab: the tab does not leave from under it. */
export function useQuestionAsked(openDialogs: OpenDialogs, tabJobs: TabJobs) {
  return useCallback(
    (jobId: string | null) => openDialogs.set("question", jobId !== null && tabJobs.all().has(jobId)),
    [openDialogs, tabJobs],
  );
}
