import {
  formatSegmentDisplay,
  type JobDto,
  type JobStatusDto,
  type RootDto,
  type VfsPathDto,
} from "@fdash/contracts";
import { type JobItem, JobsDrawer } from "@fdash/ui-kit";
import {
  dismissQuestion,
  isActiveJob,
  JOB_ACTION_COMMAND_IDS,
  jobEndings,
  jobStatuses,
  progressFraction,
  type QuestionState,
  questionToAsk,
} from "@fdash/web-core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText, reasonText } from "../features/errors/error-text.ts";
import { useJobActions } from "../features/jobs/use-jobs.ts";
import { pathLabel } from "../features/panel/crumbs.ts";
import type { Formatters } from "../features/panel/format.ts";
import { ConflictDialog } from "./conflict-dialog.tsx";

export interface JobsPanelProps {
  readonly jobs: readonly JobDto[];
  /** Whether the job list has loaded (endings are announced only from then on). */
  readonly loaded: boolean;
  readonly open: boolean;
  /** Id of the drawer element, named by the toggle's `aria-controls`. */
  readonly drawerId: string;
  readonly roots: readonly RootDto[];
  readonly formats: Formatters;
  readonly questions: QuestionState;
  readonly onQuestions: (change: (state: QuestionState) => QuestionState) => void;
  /** Whether a job command applies to a job, and running it (commands in web-core, W-13). */
  readonly isEnabled: (commandId: string, jobId: string) => boolean;
  readonly onCommand: (commandId: string, jobId: string) => void;
  readonly onNotice: (message: string) => void;
}

/** Drawer button text and accessible name of each job command. */
const ACTIONS: Readonly<Record<(typeof JOB_ACTION_COMMAND_IDS)[number], { label: string; name: string }>> = {
  "job.answer": { label: "jobs.answer", name: "jobs.answerJob" },
  "job.cancel": { label: "jobs.cancel", name: "jobs.cancelJob" },
  "job.resume": { label: "jobs.resume", name: "jobs.resumeJob" },
  "job.remove": { label: "jobs.remove", name: "jobs.removeJob" },
};

/**
 * The jobs drawer with its actions, the conflict question to answer and the announcement of jobs
 * that ended. The question shown is the job's the user chose with "Answer", else the oldest one
 * not closed; closing it leaves the job waiting, and the drawer offers to answer it later. Closing
 * it while an answer is on its way gives up on that request (R-W1): the job either took the answer
 * or still waits, and the drawer shows which.
 */
export function JobsPanel(props: JobsPanelProps) {
  const { jobs, roots, questions, onQuestions, onNotice } = props;
  const { t } = useTranslation();
  const { answer } = useJobActions();
  // The state of an answer belongs to its question: a new question starts without an error (W-8).
  const [answering, setAnswering] = useState<{
    readonly questionId: string;
    readonly busy: boolean;
    readonly error: string | null;
  } | null>(null);
  const waiting = questionToAsk(jobs, questions);
  const question = waiting?.question;
  const answerState = answering !== null && answering.questionId === question?.questionId ? answering : null;
  const answerRequest = useRef<AbortController | null>(null);
  const label = (path: VfsPathDto) => pathLabel(path, roots, t("panel.roots"));

  // Jobs that ended are announced in the status line (a polite live region), W-10.
  const statuses = useRef<ReadonlyMap<string, JobStatusDto> | undefined>(undefined);
  useEffect(() => {
    if (!props.loaded) return;
    const ended = jobEndings(statuses.current, jobs);
    statuses.current = jobStatuses(jobs);
    if (ended.length === 0) return;
    onNotice(
      ended
        .map((job) =>
          job.status === "failed" && job.error === undefined
            ? t("jobs.ended.failedNoReason", { label: job.label })
            : t(`jobs.ended.${job.status}`, {
                label: job.label,
                message: job.error === undefined ? "" : reasonText(t, job.error.code),
              }),
        )
        .join(" "),
    );
  }, [jobs, props.loaded, onNotice, t]);

  const item = (job: JobDto): JobItem => {
    const actions = JOB_ACTION_COMMAND_IDS.filter((id) => props.isEnabled(id, job.id)).map((id) => ({
      id,
      label: t(ACTIONS[id].label),
      name: t(ACTIONS[id].name, { label: job.label }),
    }));
    const fraction = progressFraction(job);
    const current = job.progress.currentItem;
    const status =
      job.status === "failed" && job.error !== undefined
        ? t("jobs.failedWith", { message: reasonText(t, job.error.code) })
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

  return (
    <>
      {props.open ? (
        <JobsDrawer
          id={props.drawerId}
          title={t("jobs.title")}
          emptyText={t("jobs.empty")}
          progressLabel={(name) => t("jobs.progress", { label: name })}
          items={jobs.map(item)}
          onAction={(jobId, commandId) => props.onCommand(commandId, jobId)}
        />
      ) : null}
      {waiting !== undefined && question !== undefined ? (
        <ConflictDialog
          key={question.questionId}
          jobLabel={waiting.label}
          question={question}
          sourceLabel={label(question.source)}
          targetLabel={label(question.target)}
          formats={props.formats}
          busy={answerState?.busy ?? false}
          error={answerState?.error ?? null}
          onClose={() => {
            answerRequest.current?.abort();
            answerRequest.current = null;
            if (answerState?.busy === true) setAnswering(null);
            onQuestions((state) => dismissQuestion(state, question.questionId));
          }}
          onAnswer={(resolution, applyToAll) => {
            const { questionId } = question;
            const controller = new AbortController();
            answerRequest.current = controller;
            setAnswering({ questionId, busy: true, error: null });
            void answer(
              waiting.id,
              { questionId, resolution, applyToAll },
              { signal: controller.signal },
            ).then((error) => {
              // Closed meanwhile: the result belongs to no dialog any more.
              if (controller.signal.aborted) return;
              answerRequest.current = null;
              setAnswering({ questionId, busy: false, error: error === null ? null : errorText(t, error) });
              // Answered: the question stays hidden until the job's events replace it.
              if (error === null) onQuestions((state) => dismissQuestion(state, questionId));
            });
          }}
        />
      ) : null}
    </>
  );
}
