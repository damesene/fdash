import type { JobDto } from "@fdash-app/contracts";
import { type ClientResult, type FrameTask, pageTaskStep } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob } from "../jobs/use-jobs.ts";
import type { usePlugins } from "./use-plugins.ts";

/** Starts a task for the page in a tab. */
export type StartPageTask = (
  tabId: string,
  pluginId: string,
  task: FrameTask,
) => Promise<ClientResult<JobDto>>;

/**
 * The tasks the pages of this window started (ADR-0045): what becomes of each one's plan is web-core's
 * `pageTaskStep`. A window that was loaded again knows none; their plans wait on the jobs' cards.
 */
export function usePageTasks(options: {
  readonly jobs: readonly JobDto[];
  /** The tabs on screen. */
  readonly shown: readonly { readonly id: string }[];
  readonly plugins: Pick<ReturnType<typeof usePlugins>, "preview" | "reviewPlan">;
  /** The job's card has nothing more to say: its preview opens. */
  readonly dismissCard: (jobId: string) => void;
}): { readonly start: StartPageTask } {
  const { jobs, shown, plugins, dismissCard } = options;
  const client = useCoreClient();
  const queryClient = useQueryClient();
  /** Job id to the tab of its page. */
  const [started, setStarted] = useState<ReadonlyMap<string, string>>(new Map());
  /** A plan is on its way to its preview. */
  const opening = useRef(false);
  const { preview, reviewPlan } = plugins;

  useEffect(() => {
    const step = pageTaskStep(jobs, started, {
      isShown: (tabId) => shown.some((tab) => tab.id === tabId),
      previewOpen: preview !== null || opening.current,
    });
    if (step.settled.length === 0) return;
    setStarted((known) => new Map([...known].filter(([jobId]) => !step.settled.includes(jobId))));
    if (step.preview === undefined) return;
    dismissCard(step.preview.jobId);
    opening.current = true;
    void reviewPlan(step.preview.planId, step.preview.jobId).finally(() => {
      opening.current = false;
    });
  }, [jobs, started, shown, preview, reviewPlan, dismissCard]);

  const start = useCallback<StartPageTask>(
    async (tabId, pluginId, { taskId, input, title }) => {
      const result = await client.startPluginTask({
        params: { id: pluginId, taskId },
        body: { input, ...(title === undefined ? {} : { title }) },
      });
      if (result.ok) {
        rememberJob(queryClient, result.value);
        setStarted((known) => new Map(known).set(result.value.id, tabId));
      }
      return result;
    },
    [client, queryClient],
  );
  return { start };
}
