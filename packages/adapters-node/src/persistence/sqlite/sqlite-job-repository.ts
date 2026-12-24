import { setImmediate } from "node:timers/promises";
import type {
  JobListFilter,
  JobLogEntry,
  JobReport,
  JobRepository,
  LeftFiles,
  RecordedStepPage,
  RecordedStepPageRequest,
} from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  err,
  type IntendedStep,
  type Job,
  type JobId,
  type JobStatus,
  type JobStep,
  ok,
  type RecordedStep,
  type Result,
} from "@fdash-app/domain";
import { copyStepsPart } from "./copied-steps.ts";
import { decodeColumn, encodeColumn, REPORT_FORMAT } from "./job-codec.ts";
import {
  decodeRow,
  type JobRow,
  jobFromRow,
  jobRowValues,
  type KeptColumns,
  recordedStepFromRow,
  stepFromRow,
} from "./job-row.ts";
import { forgetLeftFiles, readLeftFiles, saveLeftFiles } from "./left-files.ts";
import { migrate, RECORDED_STEP_SQL } from "./migrations.ts";
import type { SqliteDatabase } from "./sqlite-database.ts";
import { intentToColumn } from "./step-intent-codec.ts";

/** Log lines kept per job; older lines are dropped. */
export const MAX_LOG_LINES_PER_JOB = 1000;

const FINISHED: readonly JobStatus[] = ["succeeded", "failed", "cancelled"];

interface UnreadableColumns extends KeptColumns {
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
             step_ref_format, not_resumable, retried_as, label_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, status = excluded.status,
             owner_id = excluded.owner_id, label = excluded.label, plan_json = excluded.plan_json,
             draft_json = excluded.draft_json, task_json = excluded.task_json,
             progress_json = excluded.progress_json, error_json = excluded.error_json,
             result_json = excluded.result_json, attempt = excluded.attempt,
             created_at = excluded.created_at, started_at = excluded.started_at,
             finished_at = excluded.finished_at, not_resumable = excluded.not_resumable,
             retried_as = excluded.retried_as, label_json = excluded.label_json`,
        )
        .run(...jobRowValues(job, kept, notResumable));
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
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, source = excluded.source,
           target = excluded.target, status = excluded.status, bytes = excluded.bytes,
           error_code = excluded.error_code,
           intent_json = CASE excluded.status WHEN 'failed' THEN intent_json ELSE NULL END`,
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

  async saveIntents(jobId: JobId, steps: readonly IntendedStep[]): Promise<Result<void, DomainError>> {
    return this.#run(() => {
      const insert = this.#db.connection.prepare(
        `INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes, intent_json)
         VALUES (?, 0, ?, ?, ?, ?, 'started', 0, ?)
         ON CONFLICT (job_id, ref) DO UPDATE SET seq = 0, source = excluded.source,
           target = excluded.target, status = 'started', bytes = 0, error_code = NULL,
           intent_json = excluded.intent_json`,
      );
      this.#db.transaction(() => {
        for (const step of steps) {
          insert.run(
            jobId,
            step.ref,
            step.operationIndex,
            step.source.toString(),
            step.target.toString(),
            intentToColumn(step.intent),
          );
        }
      });
    });
  }

  /**
   * Keyset paging over the `job_steps_recorded` index (F-07): `ref > after ORDER BY ref`, one row
   * more than the page to know whether another follows. The cost of a page does not grow with the
   * pages before it.
   */
  async recordedSteps(
    jobId: JobId,
    page: RecordedStepPageRequest,
  ): Promise<Result<RecordedStepPage, DomainError>> {
    const limit = Math.max(1, Math.floor(page.limit));
    const rows = this.#query(() =>
      this.#db.connection
        .prepare(
          `SELECT ref, status, target, intent_json FROM job_steps
           WHERE job_id = ? AND ${RECORDED_STEP_SQL} AND ref > ?
           ORDER BY ref LIMIT ?`,
        )
        .all(jobId, page.after ?? "", limit + 1),
    );
    if (!rows.ok) return rows;
    const steps: RecordedStep[] = rows.value.slice(0, limit).map(recordedStepFromRow);
    return ok({ steps, more: rows.value.length > limit });
  }

  /** Each part is one transaction of a few dozen milliseconds; other requests run between them. */
  async copyRecordedSteps(from: JobId, to: JobId): Promise<Result<void, DomainError>> {
    let after: string | undefined = "";
    while (after !== undefined) {
      const start: string = after;
      const copied = this.#query(() => copyStepsPart(this.#db, from, to, start));
      if (!copied.ok) return copied;
      after = copied.value;
      await setImmediate();
    }
    return ok();
  }

  /** Ended steps of a job in order (for the job details view and tests). */
  async steps(jobId: JobId): Promise<Result<readonly JobStep[], DomainError>> {
    const rows = this.#query(() =>
      this.#db.connection
        .prepare("SELECT * FROM job_steps WHERE job_id = ? AND status <> 'started' ORDER BY seq")
        .all(jobId),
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

  async saveReport(jobId: JobId, report: JobReport): Promise<Result<void, DomainError>> {
    return this.#run(() => {
      this.#db.connection
        .prepare(
          `INSERT INTO job_reports (job_id, report_json) VALUES (?, ?)
           ON CONFLICT (job_id) DO UPDATE SET report_json = excluded.report_json`,
        )
        .run(
          jobId,
          encodeColumn(REPORT_FORMAT, { ...report, columns: [...report.columns], rows: [...report.rows] }),
        );
    });
  }

  async report(jobId: JobId): Promise<Result<JobReport, DomainError>> {
    const row = this.#query(() =>
      this.#db.connection.prepare("SELECT report_json FROM job_reports WHERE job_id = ?").get(jobId),
    );
    if (!row.ok) return row;
    if (row.value === undefined) return err(domainError("NOT_FOUND", "The job has no report", { jobId }));
    const decoded = decodeColumn(REPORT_FORMAT, String(row.value.report_json));
    if (!decoded.ok)
      return err(domainError("IO_ERROR", "The job's report cannot be read", { reason: decoded.error }));
    const { title, columns, rows } = decoded.value;
    return ok(title === undefined ? { columns, rows } : { title, columns, rows });
  }

  async saveLeftFiles(left: LeftFiles): Promise<Result<void, DomainError>> {
    return this.#run(() => saveLeftFiles(this.#db, left));
  }

  async leftFiles(): Promise<Result<readonly LeftFiles[], DomainError>> {
    return this.#query(() => readLeftFiles(this.#db));
  }

  async forgetLeftFiles(jobIds: readonly JobId[]): Promise<Result<void, DomainError>> {
    return this.#run(() => forgetLeftFiles(this.#db, jobIds));
  }

  async delete(id: JobId): Promise<Result<void, DomainError>> {
    const changes = this.#query(() => this.#db.connection.prepare("DELETE FROM jobs WHERE id = ?").run(id));
    if (!changes.ok) return changes;
    return Number(changes.value.changes) === 0
      ? err(domainError("NOT_FOUND", "Job not found", { jobId: id }))
      : ok();
  }

  async prune(options: { readonly finishedBefore: number }): Promise<Result<number, DomainError>> {
    const changes = this.#query(() =>
      this.#db.connection
        .prepare(
          `DELETE FROM jobs WHERE status IN (${FINISHED.map(() => "?").join(", ")}) AND finished_at < ?`,
        )
        .run(...FINISHED, options.finishedBefore),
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
