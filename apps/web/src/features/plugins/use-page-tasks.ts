import type { JobDto } from "@fdash-app/contracts";
import {
  allTabs,
  type ClientResult,
  type FrameTask,
  pageTaskStep,
  type TabJobs,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob } from "../jobs/use-jobs.ts";
import type { PluginOutcomes } from "./use-plugin-outcomes.ts";

/** Starts a task for the page in a tab. */
export type StartPageTask = (
  tabId: string,
  pluginId: string,
  task: FrameTask,
) => Promise<ClientResult<JobDto>>;

/**
 * The tasks the pages of this window started (ADR-0045): what becomes of each one's plan is web-core's
 * `pageTaskStep`. The tab they belong to may move to another window (`TabJobs`). A window that was loaded again
 * knows none; their plans wait on the jobs' cards.
 */
export function usePageTasks(options: {
  readonly tabJobs: TabJobs;
  readonly jobs: readonly JobDto[];
  readonly workspace: WorkspaceState;
  /** Whether the user is in the page of a tab now: a preview that opens by itself reaches nobody else. */
  readonly isAttended: (tabId: string) => boolean;
  readonly plugins: Pick<PluginOutcomes, "preview" | "reviewPlan" | "openDialogs">;
  /** The job's card has nothing more to say: its preview is open. */
  readonly dismissCard: (jobId: string) => void;
  /** The plan of such a task does not show by itself: it waits on its job's card. */
  readonly onPlanWaits: (planId: string) => void;
}): { readonly start: StartPageTask } {
  const { tabJobs, jobs, workspace, plugins } = options;
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const ofTabs = useSyncExternalStore(tabJobs.subscribe, tabJobs.all);
  /** Job id to the tab of its page. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ofTabs` is new when they changed.
  const started = useMemo(() => tabJobs.awaited, [tabJobs, ofTabs]);
  /** A plan is on its way to its preview. */
  const opening = useRef(false);
  const latest = useRef(options);
  latest.current = options;
  const { preview, reviewPlan, openDialogs } = plugins;

  useEffect(() => tabJobs.keep(allTabs(workspace).map(({ id }) => id)), [tabJobs, workspace]);
  useEffect(() => tabJobs.follow(jobs), [tabJobs, jobs]);
  useEffect(() => {
    const busy = preview !== null || opening.current;
    const step = pageTaskStep(jobs, started, (tabId) => !busy && latest.current.isAttended(tabId));
    if (step.settled.length === 0) return;
    tabJobs.settled(step.settled);
    for (const id of step.settled) {
      const waiting = jobs.find((job) => job.id === id)?.result?.planId;
      if (waiting !== undefined && id !== step.preview?.jobId) latest.current.onPlanWaits(waiting);
    }
    if (step.preview === undefined) return;
    const { jobId, planId } = step.preview;
    const tabId = started.get(jobId);
    opening.current = true;
    // The user may have gone on while the plan was fetched.
    const mayOpen = () => tabId !== undefined && latest.current.isAttended(tabId);
    const shown = reviewPlan(planId, jobId, mayOpen).then((isShown) => {
      if (isShown) latest.current.dismissCard(jobId);
      else latest.current.onPlanWaits(planId);
    });
    void openDialogs.during(shown).finally(() => {
      opening.current = false;
    });
  }, [tabJobs, jobs, started, preview, reviewPlan, openDialogs]);

  const start = useCallback<StartPageTask>(
    async (tabId, pluginId, { taskId, input, title }) => {
      const result = await client.startPluginTask({
        params: { id: pluginId, taskId },
        body: { input, ...(title === undefined ? {} : { title }) },
      });
      if (result.ok) {
        rememberJob(queryClient, result.value);
        tabJobs.taskStarted(tabId, result.value.id);
      }
      return result;
    },
    [client, queryClient, tabJobs],
  );
  return { start };
}
