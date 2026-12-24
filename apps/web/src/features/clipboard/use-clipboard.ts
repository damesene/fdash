import type { JobDto, JobLabelDto, VfsPathDto } from "@fdash-app/contracts";
import type { ClipboardActions, ClipboardDraft, CoreClientError, DraftMode } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { jobsQueryKey, rememberJob, rememberStarted } from "../jobs/use-jobs.ts";

/** A copy or cut waiting for the user's answer: "New clipboard" or "Add to existing". */
export interface DraftChoiceRequest {
  readonly mode: DraftMode;
  readonly sources: readonly VfsPathDto[];
  readonly existing: ClipboardDraft;
}

export interface ClipboardEvents {
  /** Items went to the clipboard (a new or an extended draft): the selection did its job. */
  readonly onStored: (mode: DraftMode, count: number) => void;
  /** A paste started as a job (its label, which the app renders). */
  readonly onPasted: (label: JobLabelDto) => void;
  readonly onFailed: (error: CoreClientError) => void;
}

/**
 * The clipboard (brief 11.5) on the core's drafts API: `ClipboardActions` for the clipboard
 * commands, plus the open "New clipboard or add to existing" question. A paste asks about existing
 * names in the job (conflict policy `ask`); clearing discards the draft job.
 */
export function useClipboard(events: ClipboardEvents) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [choice, setChoice] = useState<DraftChoiceRequest | null>(null);
  const latest = useRef(events);
  latest.current = events;

  const actions = useMemo((): ClipboardActions => {
    const stored = (job: JobDto, mode: DraftMode, count: number) => {
      rememberJob(queryClient, job);
      latest.current.onStored(mode, count);
    };
    return {
      createDraft: async (mode, sources) => {
        const result = await client.createDraft({ body: { kind: mode, sources: [...sources] } });
        if (result.ok) stored(result.value, mode, sources.length);
        else latest.current.onFailed(result.error);
      },
      addToDraft: async (draftId, sources) => {
        const result = await client.addToDraft({ params: { id: draftId }, body: { sources: [...sources] } });
        if (!result.ok) return latest.current.onFailed(result.error);
        // The extended draft replaces the one listed (no event may have arrived yet).
        const jobs = queryClient.getQueryData<readonly JobDto[]>(jobsQueryKey);
        if (jobs !== undefined)
          queryClient.setQueryData(
            jobsQueryKey,
            jobs.map((job) => (job.id === draftId && job.status === "draft" ? result.value : job)),
          );
        const draft = result.value.draft;
        stored(result.value, draft?.kind === "transfer" ? draft.mode : "copy", sources.length);
      },
      pasteDraft: async (draftId, targetDir) => {
        const result = await client.pasteDraft({
          params: { id: draftId },
          body: { targetDir, conflictPolicy: "ask" },
        });
        if (!result.ok) return latest.current.onFailed(result.error);
        rememberStarted(queryClient, result.value, () => latest.current.onPasted(result.value.label));
      },
      startDraft: async (draftId, targetDir) => {
        const result = await client.startDraft({ params: { id: draftId }, body: { targetDir } });
        if (!result.ok) return latest.current.onFailed(result.error);
        rememberStarted(queryClient, result.value, () => latest.current.onPasted(result.value.label));
      },
      clearDraft: async (draftId) => {
        const result = await client.discardJob({ params: { id: draftId } });
        if (!result.ok) return latest.current.onFailed(result.error);
        const jobs = queryClient.getQueryData<readonly JobDto[]>(jobsQueryKey);
        if (jobs !== undefined)
          queryClient.setQueryData(
            jobsQueryKey,
            jobs.filter((job) => job.id !== draftId),
          );
      },
      chooseDraft: (request) => setChoice(request),
    };
  }, [client, queryClient]);

  /** Answers the open question: a new draft, or the existing one extended. */
  const answer = (answer: "new" | "add" | null) => {
    const open = choice;
    setChoice(null);
    if (open === null || answer === null) return;
    if (answer === "new") void actions.createDraft(open.mode, open.sources);
    else void actions.addToDraft(open.existing.jobId, open.sources);
  };

  return { actions, choice, answer };
}
