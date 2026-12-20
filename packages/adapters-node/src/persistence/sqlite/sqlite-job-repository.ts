import type { JobListFilter, JobLogEntry, JobRepository } from "@fdash/application";
import {
  type DomainError,
  domainError,
  err,
  INITIAL_PROGRESS,
  isDomainErrorCode,
  type Job,
  type JobId,
  type JobKind,
  type JobStatus,
  type JobStep,
  type JobStepStatus,
  ok,
  type Result,
  type StepRef,
  type UserId,
  VfsPath,
} from "@fdash/domain";
import {
  DRAFT_FORMAT,
  decodeColumn,
  draftFromStored,
  draftToStored,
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
import { migrate } from "./migrations.ts";
import type { SqliteDatabase } from "./sqlite-database.ts";

/**
 * Version of the step ref text (`<operationIndex>:<segment>/<segment>`, canonical segment text) that
 * jobs record their steps in (G39). Stored with each job; a job written with another version cannot
 * be resumed, because its recorded steps would not match.
 */
const STEP_REF_FORMAT = 1;

/** Log lines kept per job; older lines are dropped. */
export const MAX_LOG_LINES_PER_JOB = 1000;

interface JobRow {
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
}

const FINISHED: readonly JobStatus[] = ["succeeded", "failed", "cancelled"];

interface UnreadableColumns {
  readonly plan?: string | null;
  readonly draft?: string | null;
  readonly task?: string | null;
  readonly derivedReason?: string;
}

/**
 * Jobs, their steps and logs in SQLite (brief 10.3). JSON columns are versioned formats
 * (ADR-0018): a job whose plan, draft or task cannot be decoded is still listed, marked
 * `notResumable` with the reason, so startup never stops on it.
 */
export class SqliteJobRepository implements JobRepository {
  readonly #db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.#db = db;
    migrate(db);
  }

  /**
   * Inserts or replaces the job. A job read with an unreadable plan, draft or task column (C-10)
   * has no value for it: the stored text is kept instead of being overwritten with NULL, and the
   * `notResumable` reason derived from it is not stored, so a later build that can read the
   * column can still resume the job.
   */
  async save(job: Job): Promise<Result<void, DomainError>> {
    return this.#run(() => {
      const kept = job.notResumable === undefined ? undefined : this.#unreadableColumns(job.id);
      const notResumable =
        job.notResumable === undefined || job.notResumable.reason === kept?.derivedReason
          ? null
          : job.notResumable.reason;
      this.#db.connection
        .prepare(
          `INSERT INTO jobs (id, kind, status, owner_id, label, plan_json, draft_json, task_json,
             progress_json, error_json, result_json, attempt, created_at, started_at, finished_at,
             step_ref_format, not_resumable)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, status = excluded.status,
             owner_id = excluded.owner_id, label = excluded.label, plan_json = excluded.plan_json,
             draft_json = excluded.draft_json, task_json = excluded.task_json,
             progress_json = excluded.progress_json, error_json = excluded.error_json,
             result_json = excluded.result_json, attempt = excluded.attempt,
             created_at = excluded.created_at, started_at = excluded.started_at,
             finished_at = excluded.finished_at, not_resumable = excluded.not_resumable`,
        )
        .run(
          job.id,
          job.kind,
          job.status,
          job.ownerId,
          job.label,
          job.plan === undefined ? (kept?.plan ?? null) : encodeColumn(PLAN_FORMAT, planToStored(job.plan)),
          job.draft === undefined
            ? (kept?.draft ?? null)
            : encodeColumn(DRAFT_FORMAT, draftToStored(job.draft)),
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
        );
    });
  }

  /**
   * The stored text of the job's columns that cannot be decoded, and the `notResumable` reason
   * derived from the row (absent when the row stores an explicit reason).
   */
  #unreadableColumns(id: JobId): UnreadableColumns | undefined {
    const row = this.#db.connection.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as unknown as
      | JobRow
      | undefined;
    if (row === undefined) return undefined;
    const decoded = decodeRow(row);
    return {
      ...(decoded.unreadable.plan ? { plan: row.plan_json } : {}),
      ...(decoded.unreadable.draft ? { draft: row.draft_json } : {}),
      ...(decoded.unreadable.task ? { task: row.task_json } : {}),
      ...(row.not_resumable === null && decoded.derivedReason !== undefined
        ? { derivedReason: decoded.derivedReason }
        : {}),
    };
  }

  async get(id: JobId): Promise<Result<Job, DomainError>> {
    const row = this.#query(() => this.#db.connection.prepare("SELECT * FROM jobs WHERE id = ?").get(id));
    if (!row.ok) return row;
    if (row.value === undefined) return err(domainError("NOT_FOUND", "Job not found", { jobId: id }));
    return ok(jobFromRow(row.value as unknown as JobRow));
  }

  async list(filter: JobListFilter): Promise<Result<readonly Job[], DomainError>> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.owner !== "all") {
      where.push("owner_id = ?");
      params.push(filter.owner.id);
    }
    if (filter.statuses !== undefined) {
      if (filter.statuses.length === 0) return ok([]);
      where.push(`status IN (${filter.statuses.map(() => "?").join(", ")})`);
      params.push(...filter.statuses);
    }
    const sql = `SELECT * FROM jobs ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
      ORDER BY created_at DESC, id DESC ${filter.limit === undefined ? "" : "LIMIT ?"}`;
    if (filter.limit !== undefined) params.push(filter.limit);
    const rows = this.#query(() => this.#db.connection.prepare(sql).all(...params));
    if (!rows.ok) return rows;
    return ok(rows.value.map((row) => jobFromRow(row as unknown as JobRow)));
  }

  async saveSteps(jobId: JobId, steps: readonly JobStep[]): Promise<Result<void, DomainError>> {
    return this.#run(() => {
      const insert = this.#db.connection.prepare(
        `INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes, error_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, status = excluded.status,
           bytes = excluded.bytes, error_code = excluded.error_code`,
      );
      this.#db.transaction(() => {
        for (const step of steps) {
          insert.run(
            jobId,
            step.seq,
            step.ref,
            step.operationIndex,
            step.source?.toString() ?? null,
            step.target?.toString() ?? null,
            step.status,
            step.bytes,
            step.errorCode ?? null,
          );
        }
      });
    });
  }

  async completedStepRefs(jobId: JobId): Promise<Result<ReadonlySet<StepRef>, DomainError>> {
    const rows = this.#query(() =>
      this.#db.connection
        .prepare("SELECT ref FROM job_steps WHERE job_id = ? AND status IN ('done', 'skipped')")
        .all(jobId),
    );
    if (!rows.ok) return rows;
    return ok(new Set(rows.value.map((row) => row.ref as StepRef)));
  }

  /** Recorded steps of a job in order (for the job details view and tests). */
  async steps(jobId: JobId): Promise<Result<readonly JobStep[], DomainError>> {
    const rows = this.#query(() =>
      this.#db.connection.prepare("SELECT * FROM job_steps WHERE job_id = ? ORDER BY seq").all(jobId),
    );
    if (!rows.ok) return rows;
    return ok(rows.value.map(stepFromRow));
  }

  async appendLogs(jobId: JobId, entries: readonly JobLogEntry[]): Promise<Result<void, DomainError>> {
    return this.#run(() => {
      const insert = this.#db.connection.prepare(
        "INSERT INTO job_logs (job_id, ts, level, message) VALUES (?, ?, ?, ?)",
      );
      this.#db.transaction(() => {
        for (const entry of entries) insert.run(jobId, entry.ts, entry.level, entry.message);
        this.#db.connection
          .prepare(
            `DELETE FROM job_logs WHERE job_id = ? AND rowid NOT IN
               (SELECT rowid FROM job_logs WHERE job_id = ? ORDER BY ts DESC, rowid DESC LIMIT ?)`,
          )
          .run(jobId, jobId, MAX_LOG_LINES_PER_JOB);
      });
    });
  }

  /** Log lines of a job, oldest first. */
  async logs(jobId: JobId): Promise<Result<readonly JobLogEntry[], DomainError>> {
    const rows = this.#query(() =>
      this.#db.connection
        .prepare("SELECT ts, level, message FROM job_logs WHERE job_id = ? ORDER BY ts, rowid")
        .all(jobId),
    );
    if (!rows.ok) return rows;
    return ok(
      rows.value.map((row) => ({
        ts: Number(row.ts),
        level: row.level as JobLogEntry["level"],
        message: String(row.message),
      })),
    );
  }

  async delete(id: JobId): Promise<Result<void, DomainError>> {
    const changes = this.#query(() => this.#db.connection.prepare("DELETE FROM jobs WHERE id = ?").run(id));
    if (!changes.ok) return changes;
    return Number(changes.value.changes) === 0
      ? err(domainError("NOT_FOUND", "Job not found", { jobId: id }))
      : ok();
  }

  async prune(options: {
    readonly finishedBefore: number;
    readonly draftsCreatedBefore: number;
  }): Promise<Result<number, DomainError>> {
    const changes = this.#query(() =>
      this.#db.connection
        .prepare(
          `DELETE FROM jobs WHERE (status IN (${FINISHED.map(() => "?").join(", ")}) AND finished_at < ?)
             OR (status = 'draft' AND created_at < ?)`,
        )
        .run(...FINISHED, options.finishedBefore, options.draftsCreatedBefore),
    );
    return changes.ok ? ok(Number(changes.value.changes)) : changes;
  }

  #run(work: () => void): Result<void, DomainError> {
    const result = this.#query(work);
    return result.ok ? ok() : result;
  }

  #query<T>(work: () => T): Result<T, DomainError> {
    try {
      return ok(work());
    } catch (error) {
      // SQLite messages name no OS paths; the code helps support.
      return err(
        domainError("IO_ERROR", "The job database could not be used", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
}

function jobFromRow(row: JobRow): Job {
  return decodeRow(row).job;
}

/**
 * Decodes a row. `unreadable` names the plan, draft and task columns that hold text this build
 * cannot read; `derivedReason` explains them (and a different step ref format) for `notResumable`.
 */
function decodeRow(row: JobRow): {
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
  const job: Job = {
    id: row.id as JobId,
    kind: row.kind as JobKind,
    status: row.status as JobStatus,
    ownerId: row.owner_id as UserId,
    label: row.label,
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
  };
  return { job, unreadable, derivedReason };
}

function stepFromRow(row: Record<string, unknown>): JobStep {
  const path = (value: unknown) => {
    if (typeof value !== "string") return undefined;
    const parsed = VfsPath.parseText(value);
    return parsed.ok ? parsed.value : undefined;
  };
  const source = path(row.source);
  const target = path(row.target);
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
