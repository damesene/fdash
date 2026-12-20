import { formatSegmentDisplay, type JobDto, type RootDto, type VfsPathDto } from "@fdash/contracts";
import { type JobItem, JobsDrawer } from "@fdash/ui-kit";
import {
  canCancel,
  canDiscard,
  canResume,
  isActiveJob,
  nextQuestion,
  progressFraction,
} from "@fdash/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type JobAction, useJobActions } from "../features/jobs/use-jobs.ts";
import { pathLabel } from "../features/panel/crumbs.ts";
import type { Formatters } from "../features/panel/format.ts";
import { ConflictDialog } from "./conflict-dialog.tsx";

export interface JobsPanelProps {
  readonly jobs: readonly JobDto[];
  readonly open: boolean;
  readonly roots: readonly RootDto[];
  readonly formats: Formatters;
  readonly onNotice: (message: string) => void;
}

/**
 * The jobs drawer with its actions, and the conflict question of the oldest waiting job. Closing
 * the question leaves the job waiting; the drawer then offers to answer it.
 */
export function JobsPanel({ jobs, open, roots, formats, onNotice }: JobsPanelProps) {
  const { t } = useTranslation();
  const { run, answer } = useJobActions();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [answering, setAnswering] = useState<{ readonly busy: boolean; readonly error: string | null }>({
    busy: false,
    error: null,
  });
  const waiting = nextQuestion(jobs);
  const question = waiting?.question;
  const label = (path: VfsPathDto) => pathLabel(path, roots, t("panel.roots"));

  const item = (job: JobDto): JobItem => {
    const actions: { id: string; label: string }[] = [];
    if (job.status === "waitingInput" && job.question !== undefined)
      actions.push({ id: "answer", label: t("jobs.answer") });
    if (canCancel(job)) actions.push({ id: "cancel", label: t("jobs.cancel") });
    if (canResume(job)) actions.push({ id: "resume", label: t("jobs.resume") });
    if (canDiscard(job)) actions.push({ id: "discard", label: t("jobs.remove") });
    const fraction = progressFraction(job);
    const current = job.progress.currentItem;
    const status =
      job.status === "failed" && job.error !== undefined
        ? t("jobs.failedWith", { message: job.error.message })
        : job.status === "interrupted" && job.notResumable !== undefined
          ? t("jobs.notResumable")
          : t(`jobs.status.${job.status}`);
    return {
      id: job.id,
      label: job.label,
      status,
      showProgress: isActiveJob(job),
      ...(fraction === undefined ? {} : { fraction }),
      ...(current === undefined || !isActiveJob(job)
        ? {}
        : { detail: formatSegmentDisplay(current.segments.at(-1) ?? current.rootId) }),
      actions,
    };
  };

  const onAction = (jobId: string, action: string) => {
    if (action === "answer") {
      setDismissed(null);
      return;
    }
    void run(jobId, action as JobAction).then((error) => {
      if (error !== null) onNotice(t("jobs.actionFailed", { message: error }));
    });
  };

  return (
    <>
      {open ? (
        <JobsDrawer
          title={t("jobs.title")}
          emptyText={t("jobs.empty")}
          progressLabel={(name) => t("jobs.progress", { label: name })}
          items={jobs.map(item)}
          onAction={onAction}
        />
      ) : null}
      {waiting !== undefined && question !== undefined && question.questionId !== dismissed ? (
        <ConflictDialog
          key={question.questionId}
          jobLabel={waiting.label}
          question={question}
          sourceLabel={label(question.source)}
          targetLabel={label(question.target)}
          formats={formats}
          busy={answering.busy}
          error={answering.error}
          onClose={() => setDismissed(question.questionId)}
          onAnswer={(resolution, applyToAll) => {
            setAnswering({ busy: true, error: null });
            void answer(waiting.id, { questionId: question.questionId, resolution, applyToAll }).then(
              (error) => {
                setAnswering({ busy: false, error });
                // Answered: the question stays hidden until the job's events replace it.
                if (error === null) setDismissed(question.questionId);
              },
            );
          }}
        />
      ) : null}
    </>
  );
}
