import type { PlanDto } from "@fdash-app/contracts";
import type { CoreClientError } from "@fdash-app/web-core";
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
 * told to look at the jobs.
 */
export function usePlanPreview(t: TFunction, setNotice: PostMessage) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<ShownPlan | null>(null);
  const latest = useRef(preview);
  latest.current = preview;
  const cancelled = useRef(new Set<string>());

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
        cancelled.current.add(plan.id);
        setPreview(null);
        void client.discardPlan({ params: { id: plan.id } });
        answered();
        return;
      }
      if (preview.sending) return;
      /** Another plan may be shown by the time the core answers, or none. */
      const settle = (next: ShownPlan | null) =>
        setPreview((current) => (current?.plan.id === plan.id ? next : current));
      settle({ ...preview, sending: true, refusal: null });
      const request =
        excluded.length === 0 ? { planId: plan.id } : { planId: plan.id, excludedOperations: [...excluded] };
      void client.submitJob({ body: request }).then((result) => {
        if (!result.ok && result.error.kind === "api") {
          const refusal = refusalText(t, result.error);
          if (latest.current?.plan.id === plan.id) settle({ ...preview, sending: false, refusal });
          else if (!cancelled.current.has(plan.id))
            setNotice(t("plugins.planRefused", { title: plan.title, reason: refusal }), "error");
          return;
        }
        settle(null);
        if (!result.ok) {
          const reason = errorText(t, result.error);
          return setNotice(t("plugins.planUnknown", { title: plan.title, reason }), "error");
        }
        answered();
        rememberStarted(queryClient, result.value, () =>
          setNotice(t("plugins.planSubmitted", { title: plan.title })),
        );
      });
    },
    [client, preview, queryClient, setNotice, t],
  );

  return {
    preview,
    showPlan: useCallback(
      (plan: PlanDto, pageTaskId?: string) => setPreview({ plan, sending: false, refusal: null, pageTaskId }),
      [],
    ),
    decide,
  };
}
