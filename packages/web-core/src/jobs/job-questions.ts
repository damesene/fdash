import type { JobDto, JobStatusDto } from "@fdash-app/contracts";
import { isFinished } from "./job-list.ts";

/** Which conflict questions the user closed, and the job whose question they chose to answer. */
export interface QuestionState {
  /**
   * Questions the user closed or answered, by {@link questionKey} (a question id is unique only
   * within its job: every job's first question is `q1`); they are not asked again on their own.
   */
  readonly dismissed: ReadonlySet<string>;
  /** The job whose "Answer" the user pressed; its question is asked first. */
  readonly chosenJobId: string | null;
}

export const INITIAL_QUESTION_STATE: QuestionState = { dismissed: new Set(), chosenJobId: null };

/** The key of a job's question: its job id with its question id, unique across jobs. */
function questionKey(jobId: string, questionId: string): string {
  return JSON.stringify([jobId, questionId]);
}

function asks(job: JobDto): job is JobDto & { readonly question: NonNullable<JobDto["question"]> } {
  return job.status === "waitingInput" && job.question !== undefined;
}

/**
 * The job whose question the dialog shows: the chosen job while it asks, else the oldest waiting
 * job whose question the user has not closed.
 */
export function questionToAsk(jobs: readonly JobDto[], state: QuestionState): JobDto | undefined {
  const chosen = jobs.find((job) => job.id === state.chosenJobId);
  if (chosen !== undefined && asks(chosen)) return chosen;
  return [...jobs]
    .filter((job) => asks(job) && !state.dismissed.has(questionKey(job.id, job.question.questionId)))
    .sort((a, b) => a.createdAt - b.createdAt)[0];
}

/**
 * The jobs this window asks about: not those that belong to a window of their own, unless the user chose here to answer one
 * (ADR-0038, amendment of 2026-12-26).
 */
export function jobsAskedHere(
  jobs: readonly JobDto[],
  elsewhere: ReadonlySet<string>,
  { chosenJobId }: Pick<QuestionState, "chosenJobId">,
): readonly JobDto[] {
  return elsewhere.size === 0 ? jobs : jobs.filter(({ id }) => id === chosenJobId || !elsewhere.has(id));
}

/** The user pressed "Answer" on a job: ask its question even when closed before. */
export function chooseQuestion(state: QuestionState, job: JobDto): QuestionState {
  const dismissed = new Set(state.dismissed);
  if (job.question !== undefined) dismissed.delete(questionKey(job.id, job.question.questionId));
  return { dismissed, chosenJobId: job.id };
}

/** The user closed a question (or answered it): do not ask it again on its own. */
export function dismissQuestion(state: QuestionState, jobId: string, questionId: string): QuestionState {
  return { dismissed: new Set(state.dismissed).add(questionKey(jobId, questionId)), chosenJobId: null };
}

/** Status of every job by id, to compare with the next list (see {@link jobEndings}). */
export function jobStatuses(jobs: readonly JobDto[]): ReadonlyMap<string, JobStatusDto> {
  return new Map(jobs.map((job) => [job.id, job.status]));
}

/**
 * Jobs that ended since `previous` (succeeded, failed or cancelled now, and not ended before), to
 * announce them (brief 11.6, 11.10). Without a previous list (still loading) nothing is announced.
 */
export function jobEndings(
  previous: ReadonlyMap<string, JobStatusDto> | undefined,
  jobs: readonly JobDto[],
): readonly JobDto[] {
  if (previous === undefined) return [];
  return jobs.filter((job) => {
    const before = previous.get(job.id);
    return isFinished(job) && (before === undefined || !isFinishedStatus(before));
  });
}

function isFinishedStatus(status: JobStatusDto): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}
