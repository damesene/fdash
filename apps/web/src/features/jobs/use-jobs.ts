import type { JobAnswerDto, JobDto } from "@fdash/contracts";
import {
  applyJobEvent,
  type CallOptions,
  type CoreClient,
  type CoreClientError,
  type CoreSignal,
  isFinished,
  type JobActionKind,
  sortJobs,
} from "@fdash/web-core";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { rootsQueryKey } from "../panel/use-panel-view.ts";
import { pluginsQueryKey } from "../plugins/plugin-keys.ts";
import { type StoredSettings, settingsQueryKey } from "../settings/use-settings.ts";
import { bookmarksQueryKey, type StoredBookmarks, tabSetsQueryKey } from "../user-data/use-user-data.ts";
import { userDataQueryKey } from "../user-data/user-data-sync.ts";

export const jobsQueryKey = ["jobs"] as const;
const listingsKey = ["listing"] as const;

/** The user's jobs, newest and active first; kept current by {@link useCoreEvents}. */
export function useJobs(): {
  readonly jobs: readonly JobDto[];
  readonly loaded: boolean;
  readonly error: Error | null;
} {
  const client = useCoreClient();
  const query = useQuery({
    queryKey: jobsQueryKey,
    queryFn: async () => (await callValue(client.listJobs())).jobs as readonly JobDto[],
    select: sortJobs,
  });
  return { jobs: query.data ?? [], loaded: query.isSuccess, error: query.error };
}

/**
 * Applies a live signal to the query cache: job events patch the job list, a finished job and a
 * resync refresh listings (file watching arrives in M4), `settings.changed` and `bookmarks.changed`
 * reload newer data, `tabSets.changed` reloads the tab sets. Exported for tests.
 */
export function applySignal(queryClient: QueryClient, signal: CoreSignal): void {
  if (signal.type === "resync") {
    for (const key of [
      jobsQueryKey,
      settingsQueryKey,
      listingsKey,
      rootsQueryKey,
      tabSetsQueryKey,
      bookmarksQueryKey,
      ["userData"],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    return;
  }
  if (signal.type !== "event") return;
  const { message } = signal;
  if (message.type === "settings.changed") {
    const known = queryClient.getQueryData<StoredSettings>(settingsQueryKey);
    if (known === undefined || known.revision < message.payload.revision) {
      void queryClient.invalidateQueries({ queryKey: settingsQueryKey });
    }
    return;
  }
  if (message.type === "bookmarks.changed") {
    const known = queryClient.getQueryData<StoredBookmarks>(bookmarksQueryKey);
    if (known === undefined || known.revision < message.payload.revision) {
      void queryClient.invalidateQueries({ queryKey: bookmarksQueryKey });
    }
    return;
  }
  if (message.type === "userData.changed") {
    // A document's revision tells whether it is newer than the one known; items always reload.
    const key = userDataQueryKey(message.payload.key);
    const known = queryClient.getQueryData<{ readonly revision?: number }>(key);
    const { revision, id } = message.payload;
    if (
      id !== undefined ||
      known?.revision === undefined ||
      revision === undefined ||
      known.revision < revision
    ) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    return;
  }
  if (message.type === "tabSets.changed") {
    void queryClient.invalidateQueries({ queryKey: tabSetsQueryKey });
    return;
  }
  if (message.type === "plugins.changed") {
    void queryClient.invalidateQueries({ queryKey: pluginsQueryKey });
    return;
  }
  const jobs = queryClient.getQueryData<readonly JobDto[]>(jobsQueryKey);
  if (jobs !== undefined) queryClient.setQueryData(jobsQueryKey, applyJobEvent(jobs, message));
  // A list request on its way may answer with a state older than this event: ask again (the core
  // saves a job before announcing it, so the new answer includes the event).
  if (message.type.startsWith("job.") && queryClient.isFetching({ queryKey: jobsQueryKey }) > 0) {
    void queryClient.invalidateQueries({ queryKey: jobsQueryKey });
  }
  if (message.type === "job.updated" && isFinished(message.payload.job)) {
    void queryClient.invalidateQueries({ queryKey: listingsKey });
  }
}

/** Listens to the core's live events while the app runs; returns whether the connection is up. */
export function useCoreEvents(): boolean {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(true);
  useEffect(
    () =>
      client.subscribe((signal) => {
        if (signal.type === "connection") setConnected(signal.connected);
        else applySignal(queryClient, signal);
      }),
    [client, queryClient],
  );
  return connected;
}

/**
 * Adds a job the core returned to the list when its event has not arrived yet. A job already listed
 * stays as its events left it: a reply can arrive after a newer event (the job finished between
 * the core's reply and its arrival), and events are ordered while replies are not. One exception:
 * a listed job still waiting for Start that the reply shows started (a paste or Start turns the
 * waiting job itself into the job, with its id) takes the reply, so its chip changes in place at
 * once and a second Ctrl+V does not find it.
 */
export function rememberJob(queryClient: QueryClient, job: JobDto): void {
  const jobs = queryClient.getQueryData<readonly JobDto[]>(jobsQueryKey);
  if (jobs === undefined) return;
  const known = jobs.find((listed) => listed.id === job.id);
  if (known === undefined) queryClient.setQueryData(jobsQueryKey, [...jobs, job]);
  else if (known.status === "draft" && job.status !== "draft")
    queryClient.setQueryData(
      jobsQueryKey,
      jobs.map((listed) => (listed.id === job.id ? job : listed)),
    );
}

export type JobAction = JobActionKind;

/** Runs a job action, the answer to a question and "Clear finished"; resolves to the error or `null`. */
export function useJobActions() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const run = useCallback(
    (jobId: string, action: JobAction) => runJobAction(client, queryClient, jobId, action),
    [client, queryClient],
  );
  const answer = useCallback(
    async (
      jobId: string,
      reply: JobAnswerDto,
      options: CallOptions = {},
    ): Promise<CoreClientError | null> => {
      const result = await client.answerJob(jobId, reply, options);
      if (!result.ok) return result.error;
      rememberJob(queryClient, result.value);
      return null;
    },
    [client, queryClient],
  );
  // The core announces each removed job (`job.removed`); the list is read again as well, so it
  // matches the core even when an event was missed.
  const clearFinished = useCallback(async (): Promise<CoreClientError | null> => {
    const result = await client.clearFinishedJobs();
    if (!result.ok) return result.error;
    void queryClient.invalidateQueries({ queryKey: jobsQueryKey });
    return null;
  }, [client, queryClient]);
  return { run, answer, clearFinished };
}

async function runJobAction(
  client: CoreClient,
  queryClient: QueryClient,
  jobId: string,
  action: JobAction,
): Promise<CoreClientError | null> {
  if (action === "discard") {
    const result = await client.discardJob(jobId);
    if (!result.ok) return result.error;
    const jobs = queryClient.getQueryData<readonly JobDto[]>(jobsQueryKey);
    if (jobs !== undefined)
      queryClient.setQueryData(
        jobsQueryKey,
        jobs.filter((job) => job.id !== jobId),
      );
    return null;
  }
  const result =
    action === "cancel"
      ? await client.cancelJob(jobId)
      : action === "retry"
        ? await client.retryJob(jobId)
        : await client.resumeJob(jobId);
  if (!result.ok) return result.error;
  rememberJob(queryClient, result.value);
  return null;
}
