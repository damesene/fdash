import {
  formatSegmentDisplay,
  type JobAnswerDto,
  type JobDto,
  type JobStatusDto,
  type RootDto,
  type VfsPathDto,
} from "@fdash-app/contracts";
import {
  dismissQuestion,
  jobEndings,
  jobStatuses,
  jobsAskedHere,
  pathLabel,
  type QuestionState,
  questionToAsk,
} from "@fdash-app/web-core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { jobName } from "../features/jobs/job-label-text.ts";
import { useJobActions } from "../features/jobs/use-jobs.ts";
import type { Formatters } from "../features/panel/format.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { ChoiceDialog } from "./choice-dialog.tsx";
import { ConflictDialog } from "./conflict-dialog.tsx";
import { InvalidNameDialog } from "./invalid-name-dialog.tsx";
import { endedText } from "./job-status.ts";

export interface JobQuestionsProps {
  readonly jobs: readonly JobDto[];
  /** Those that belong to other windows, which ask and tell about them (`jobsAskedHere`). */
  readonly elsewhere: ReadonlySet<string>;
  /** Whether the job list has loaded (endings are announced only from then on). */
  readonly loaded: boolean;
  readonly roots: readonly RootDto[];
  readonly formats: Formatters;
  readonly questions: QuestionState;
  readonly onQuestions: (change: (state: QuestionState) => QuestionState) => void;
  readonly onNotice: PostMessage;
  /** Which job's question is open now; `null`: none. */
  readonly onAsked: (jobId: string | null) => void;
}

/**
 * The question a job asks (a conflict, a name the target cannot store, or a plugin task's choice) and the announcement of jobs that ended, in every layout (the
 * jobs list itself belongs to each layout: the jobs panel each composition anchors). The question
 * shown is the job's the user chose with "Answer", else the oldest one not closed; closing it
 * leaves the job waiting, and the jobs list offers to answer it later. Closing it while an answer
 * is on its way gives up on that request (R-W1): the job either took the answer or still waits,
 * and the list shows which.
 */
export function JobQuestions(props: JobQuestionsProps) {
  const { jobs, elsewhere, roots, questions, onQuestions, onNotice, onAsked } = props;
  const { t } = useTranslation();
  const { answer, run } = useJobActions();
  // The state of an answer belongs to its question: a new question starts without an error (W-8).
  const [answering, setAnswering] = useState<{
    readonly jobId: string;
    readonly questionId: string;
    readonly busy: boolean;
    readonly error: string | null;
  } | null>(null);
  const waiting = questionToAsk(jobsAskedHere(jobs, elsewhere, questions), questions);
  const question = waiting?.question;
  const askedJob = waiting?.id ?? null;
  useEffect(() => onAsked(askedJob), [onAsked, askedJob]);
  const answerState =
    answering !== null && answering.jobId === waiting?.id && answering.questionId === question?.questionId
      ? answering
      : null;
  const answerRequest = useRef<AbortController | null>(null);
  const label = (path: VfsPathDto) => pathLabel(path, roots, t("panel.roots"));

  // Jobs that ended are announced in the status line (a polite live region), W-10.
  const statuses = useRef<ReadonlyMap<string, JobStatusDto> | undefined>(undefined);
  useEffect(() => {
    if (!props.loaded) return;
    const ended = jobEndings(statuses.current, jobs).filter(({ id }) => !elsewhere.has(id));
    statuses.current = jobStatuses(jobs);
    if (ended.length === 0) return;
    onNotice(
      ended.map((job) => endedText(t, job)).join(" "),
      ended.some((job) => job.status === "failed") ? "error" : "info",
    );
  }, [jobs, elsewhere, props.loaded, onNotice, t]);

  if (waiting === undefined || question === undefined) return null;
  const close = () => {
    answerRequest.current?.abort();
    answerRequest.current = null;
    if (answerState?.busy === true) setAnswering(null);
    onQuestions((state) => dismissQuestion(state, waiting.id, question.questionId));
  };
  const reply = (body: JobAnswerDto) => {
    const { questionId } = question;
    const jobId = waiting.id;
    const controller = new AbortController();
    answerRequest.current = controller;
    setAnswering({ jobId, questionId, busy: true, error: null });
    void answer(jobId, body, { signal: controller.signal }).then((error) => {
      // Closed meanwhile: the result belongs to no dialog any more.
      if (controller.signal.aborted) return;
      answerRequest.current = null;
      setAnswering({ jobId, questionId, busy: false, error: error === null ? null : errorText(t, error) });
      // Answered: the question stays hidden until the job's events replace it.
      if (error === null) onQuestions((state) => dismissQuestion(state, jobId, questionId));
    });
  };
  const busy = answerState?.busy ?? false;
  const error = answerState?.error ?? null;
  if (question.kind === "choice") {
    return (
      <ChoiceDialog
        key={question.questionId}
        jobLabel={jobName(t, waiting.label)}
        title={question.title}
        message={question.message}
        choices={question.choices}
        defaultChoice={question.defaultChoice}
        busy={busy}
        error={error}
        onClose={close}
        onChoose={(choice) => reply({ questionId: question.questionId, choice })}
      />
    );
  }
  if (question.kind === "invalidName") {
    return (
      <InvalidNameDialog
        key={question.questionId}
        jobLabel={jobName(t, waiting.label)}
        question={question}
        sourceLabel={label(question.source)}
        targetLabel={label(question.target)}
        suggestedName={formatSegmentDisplay(question.suggestedName)}
        busy={busy}
        error={error}
        onClose={close}
        onCancelJob={() => {
          close();
          void run(waiting.id, "cancel");
        }}
        onAnswer={(resolution, applyToAll) =>
          reply({ questionId: question.questionId, resolution, applyToAll })
        }
      />
    );
  }
  return (
    <ConflictDialog
      key={question.questionId}
      jobLabel={jobName(t, waiting.label)}
      question={question}
      sourceLabel={label(question.source)}
      targetLabel={label(question.target)}
      formats={props.formats}
      busy={busy}
      error={error}
      onClose={close}
      onAnswer={(resolution, applyToAll) =>
        reply({ questionId: question.questionId, resolution, applyToAll })
      }
    />
  );
}
