import {
  domainError,
  INITIAL_PROGRESS,
  isDomainErrorCode,
  type Job,
  type JobId,
  type JobKind,
  type JobStatus,
  type JobStep,
  type JobStepStatus,
  ok,
  type RecordedStep,
  type Result,
  type RootId,
  type StepIntent,
  type StepRef,
  type UserId,
  VfsPath,
} from "@fdash-app/domain";
import { DRAFT_FORMAT, draftFromStored, draftToStored } from "./draft-codec.ts";
import {
  decodeColumn,
  ERROR_FORMAT,
  encodeColumn,
  errorFromStored,
  errorToStored,
  PLAN_FORMAT,
  PROGRESS_FORMAT,
  planFromStored,
  planToStored,
  progressFromStored,
  progressToStored,
  RESULT_FORMAT,
  resultFromStored,
  resultToStored,
  TASK_FORMAT,
  taskFromStored,
  taskToStored,
} from "./job-codec.ts";
import { labelColumns, labelFromColumns } from "./label-codec.ts";
import { intentFromColumn } from "./step-intent-codec.ts";

/** Rows of the `jobs` and `job_steps` tables and how jobs map to and from them (ADR-0018). */

/**
 * Version of the step ref text (`<operationIndex>:<segment>/<segment>`, canonical segment text) that
 * jobs record their steps in (G39). Stored with each job; a job written with another version cannot
 * be resumed, because its recorded steps would not match.
 */
const STEP_REF_FORMAT = 1;

export interface JobRow {
  id: string;
  kind: string;
  status: string;
  owner_id: string;
  label: string;
  plan_json: string | null;
  draft_json: string | null;
  task_json: string | null;
  progress_json: string;
  error_json: string | null;
  result_json: string | null;
  attempt: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  step_ref_format: number;
  not_resumable: string | null;
  /** Schema version 4: the retry of a failed job (NULL in rows written before). */
  retried_as: string | null;
  /** Schema version 5: the structured label (NULL in rows written before: `label` holds its text). */
  label_json: string | null;
}

/** The stored text of plan, draft and task columns a save must keep (they could not be decoded). */
export interface KeptColumns {
  readonly plan?: string | null;
  readonly draft?: string | null;
  readonly task?: string | null;
}

/**
 * The values of a `jobs` row for `job`, in column order (`id` to `not_resumable`, then
 * `retried_as` and `label_json`). A column the job has no value for keeps its `kept` text.
 */
export function jobRowValues(
  job: Job,
  kept: KeptColumns | undefined,
  notResumable: string | null,
): (string | number | null)[] {
  const label = labelColumns(job.label);
  return [
    job.id,
    job.kind,
    job.status,
    job.ownerId,
    label.text,
    job.plan === undefined ? (kept?.plan ?? null) : encodeColumn(PLAN_FORMAT, planToStored(job.plan)),
    job.draft === undefined ? (kept?.draft ?? null) : encodeColumn(DRAFT_FORMAT, draftToStored(job.draft)),
    job.task === undefined ? (kept?.task ?? null) : encodeColumn(TASK_FORMAT, taskToStored(job.task)),
    encodeColumn(PROGRESS_FORMAT, progressToStored(job.progress)),
    job.error === undefined ? null : encodeColumn(ERROR_FORMAT, errorToStored(job.error)),
    job.result === undefined ? null : encodeColumn(RESULT_FORMAT, resultToStored(job.result)),
    job.attempt,
    job.createdAt,
    job.startedAt ?? null,
    job.finishedAt ?? null,
    STEP_REF_FORMAT,
    notResumable,
    job.retriedAs ?? null,
    label.json,
  ];
}

export function jobFromRow(row: JobRow): Job {
  return decodeRow(row).job;
}

/**
 * Decodes a row. `unreadable` names the plan, draft and task columns that hold text this build
 * cannot read; `derivedReason` explains them (and a different step ref format) for `notResumable`.
 */
export function decodeRow(row: JobRow): {
  readonly job: Job;
  readonly unreadable: { readonly plan: boolean; readonly draft: boolean; readonly task: boolean };
  readonly derivedReason: string | undefined;
} {
  const problems: string[] = [];
  const unreadable = { plan: false, draft: false, task: false };
  const decodeOptional = <T>(
    column: keyof typeof unreadable,
    text: string | null,
    decode: (text: string) => Result<T, string>,
  ) => {
    if (text === null) return undefined;
    const decoded = decode(text);
    if (decoded.ok) return decoded.value;
    problems.push(decoded.error);
    unreadable[column] = true;
    return undefined;
  };
  const plan = decodeOptional("plan", row.plan_json, (text) => {
    const stored = decodeColumn(PLAN_FORMAT, text);
    return stored.ok ? planFromStored(stored.value) : stored;
  });
  const draft = decodeOptional("draft", row.draft_json, (text) => {
    const stored = decodeColumn(DRAFT_FORMAT, text);
    return stored.ok ? draftFromStored(stored.value) : stored;
  });
  const task = decodeOptional("task", row.task_json, (text) => {
    const stored = decodeColumn(TASK_FORMAT, text);
    return stored.ok ? ok(taskFromStored(stored.value)) : stored;
  });
  // Progress, error and result only describe the job; when unreadable they are replaced.
  const progress = (() => {
    const stored = decodeColumn(PROGRESS_FORMAT, row.progress_json);
    if (!stored.ok) return INITIAL_PROGRESS;
    const decoded = progressFromStored(stored.value);
    return decoded.ok ? decoded.value : INITIAL_PROGRESS;
  })();
  const error = (() => {
    if (row.error_json === null) return undefined;
    const stored = decodeColumn(ERROR_FORMAT, row.error_json);
    return stored.ok
      ? errorFromStored(stored.value)
      : domainError("IO_ERROR", "The stored error of this job is unreadable");
  })();
  const result = (() => {
    if (row.result_json === null) return undefined;
    const stored = decodeColumn(RESULT_FORMAT, row.result_json);
    return stored.ok ? resultFromStored(stored.value) : undefined;
  })();
  if (row.step_ref_format !== STEP_REF_FORMAT) {
    problems.push(
      `its steps were recorded in format ${row.step_ref_format}, this build reads ${STEP_REF_FORMAT}`,
    );
  }
  const derivedReason = problems.length === 0 ? undefined : problems.join("; ");
  const reason = row.not_resumable ?? derivedReason;
  // The label only describes the job; when unreadable its text column stands in.
  const decodedLabel = labelFromColumns(row.label, row.label_json);
  const job: Job = {
    id: row.id as JobId,
    kind: row.kind as JobKind,
    status: row.status as JobStatus,
    ownerId: row.owner_id as UserId,
    label: decodedLabel.ok ? decodedLabel.value : { kind: "text", text: row.label },
    progress,
    createdAt: row.created_at,
    attempt: row.attempt,
    ...(plan === undefined ? {} : { plan }),
    ...(draft === undefined ? {} : { draft }),
    ...(task === undefined ? {} : { task }),
    ...(error === undefined ? {} : { error }),
    ...(result === undefined ? {} : { result }),
    ...(row.started_at === null ? {} : { startedAt: row.started_at }),
    ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
    ...(reason === undefined ? {} : { notResumable: { reason } }),
    ...(row.retried_as === null ? {} : { retriedAs: row.retried_as as JobId }),
  };
  return { job, unreadable, derivedReason };
}

/** Stand for a stored target and intent that cannot be read: no item is there or looks like it. */
const UNREADABLE_TARGET = VfsPath.root("unreadable" as RootId);
const UNREADABLE_INTENT: StepIntent = { source: { kind: "other", mtimeMs: Number.MIN_SAFE_INTEGER } };

/**
 * A step as a resume reads it. A begun step that cannot be read is given an intent that matches
 * nothing, so the step is done again and its end is never guessed.
 */
export function recordedStepFromRow(row: Record<string, unknown>): RecordedStep {
  const ref = String(row.ref) as StepRef;
  if (row.status === "skipped") return { ref, status: row.status };
  if (row.status === "done") {
    const target = pathFromColumn(row.target);
    const intent = intentFromColumn(row.intent_json);
    return {
      ref,
      status: row.status,
      ...(target === undefined ? {} : { target }),
      ...(intent === undefined ? {} : { intent }),
    };
  }
  // Begun, or failed with its intent kept: what it did has to be looked up.
  return {
    ref,
    status: "started",
    target: pathFromColumn(row.target) ?? UNREADABLE_TARGET,
    intent: intentFromColumn(row.intent_json) ?? UNREADABLE_INTENT,
  };
}

function pathFromColumn(value: unknown): VfsPath | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = VfsPath.parseText(value);
  return parsed.ok ? parsed.value : undefined;
}

export function stepFromRow(row: Record<string, unknown>): JobStep {
  const source = pathFromColumn(row.source);
  const target = pathFromColumn(row.target);
  const code =
    typeof row.error_code === "string" && isDomainErrorCode(row.error_code) ? row.error_code : undefined;
  return {
    seq: Number(row.seq),
    operationIndex: Number(row.operation_index),
    ref: String(row.ref) as StepRef,
    status: String(row.status) as JobStepStatus,
    bytes: Number(row.bytes),
    ...(source === undefined ? {} : { source }),
    ...(target === undefined ? {} : { target }),
    ...(code === undefined ? {} : { errorCode: code }),
  };
}
