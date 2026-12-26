import type { PlanDto } from "@fdash-app/contracts";
import { type CoreClientError, linkedEdits, type OpenDialogs } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import { rememberStarted } from "../jobs/use-jobs.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";

/** A plan in the preview dialog. */
export interface ShownPlan {
  readonly plan: PlanDto;
  /** Run was pressed and the core has not answered yet. */
  readonly sending: boolean;
  /** Why the core refused the last Run. */
  readonly refusal: string | null;
  /** The job of the page's task that proposed it (ADR-0045): answering the preview is the end of it. */
  readonly pageTaskId?: string | undefined;
  /** It opened by itself or for a page, not by a press of the user: nothing they do now may be meant for it. */
  readonly unasked?: boolean | undefined;
}

/** Why the core refused a plan, with the path it is about when it names one. */
function refusalText(t: TFunction, error: CoreClientError): string {
  const reason = errorText(t, error);
  const path = error.kind === "api" ? error.details?.path : undefined;
  return typeof path === "string" ? t("plugins.planRefusedAt", { path, reason }) : reason;
}

/**
 * The plan a plugin proposed, until the user runs or discards it (brief 8.5). It stays only when the core
 * refused it. When the answer was lost, the core may have the job already, made without a look at ticks
 * changed since: submitting the plan again answers that job (ADR-0017). So the preview closes and the user is
 * told to look at the jobs. A preview that is open is never replaced: what is under the pointer stays.
 */
export function usePlanPreview(
  t: TFunction,
  setNotice: PostMessage,
  onJobStarted: (jobId: string, taskId?: string) => void,
  openDialogs: Pick<OpenDialogs, "set">,
) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<ShownPlan | null>(null);
  /** What is shown now, also between two renders. */
  const latest = useRef<ShownPlan | null>(null);
  const put = useCallback(
    (next: ShownPlan | null) => {
      latest.current = next;
      // That it is closed is said once the screens know (`useScreens`): one that left before would never hear of it.
      if (next !== null) openDialogs.set("preview", true);
      setPreview(next);
    },
    [openDialogs],
  );

  /**
   * Runs the previewed plan as a job without the operations the user unticked (`true`), or discards it
   * (`false`), also while the core still answers Run: a job it started then is announced all the same.
   */
  const decide = useCallback(
    (run: boolean, excluded: readonly number[] = []) => {
      if (preview === null) return;
      const { plan, pageTaskId } = preview;
      const answered = () => {
        if (pageTaskId !== undefined) void client.discardJob({ params: { id: pageTaskId } });
      };
      if (!run) {
        put(null);
        void client.discardPlan({ params: { id: plan.id } });
        answered();
        return;
      }
      if (preview.sending) return;
      /** The user may have closed it by the time the core answers, and another plan may be shown. */
      const settle = (next: ShownPlan | null) => {
        if (latest.current?.plan.id === plan.id) put(next);
      };
      settle({ ...preview, sending: true, refusal: null });
      // They were not ticked at first, so the user chose them.
      const separated = linkedEdits(plan).filter((index) => !excluded.includes(index));
      const request = {
        planId: plan.id,
        ...(excluded.length === 0 ? {} : { excludedOperations: [...excluded] }),
        ...(separated.length === 0 ? {} : { separateHardLinks: separated }),
      };
      void client.submitJob({ body: request }).then((result) => {
        if (!result.ok && result.error.kind === "api") {
          settle({ ...preview, sending: false, refusal: refusalText(t, result.error) });
          return;
        }
        settle(null);
        if (!result.ok) {
          const reason = errorText(t, result.error);
          return setNotice(t("plugins.planUnknown", { title: plan.title, reason }), "error");
        }
        answered();
        onJobStarted(result.value.id, pageTaskId);
        rememberStarted(queryClient, result.value, () =>
          setNotice(t("plugins.planSubmitted", { title: plan.title })),
        );
      });
    },
    [client, onJobStarted, preview, put, queryClient, setNotice, t],
  );

  return {
    preview,
    /** Shows a plan and answers whether it did: not while another one is shown. */
    showPlan: useCallback(
      (plan: PlanDto, how: Pick<ShownPlan, "pageTaskId" | "unasked"> = {}): boolean => {
        if (latest.current !== null) return false;
        put({ plan, sending: false, refusal: null, ...how });
        return true;
      },
      [put],
    ),
    decide,
    /** The plan was answered in another window: its preview closes. */
    dropPlan: useCallback(
      (planId: string) => {
        if (latest.current?.plan.id === planId) put(null);
      },
      [put],
    ),
  };
}
