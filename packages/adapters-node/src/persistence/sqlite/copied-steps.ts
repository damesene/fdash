import type { JobId } from "@fdash-app/domain";
import { RECORDED_STEP_SQL } from "./migrations.ts";
import type { SqliteDatabase } from "./sqlite-database.ts";

/** Steps given to a retry in one transaction. */
export const STEPS_PER_COPY = 5000;

/**
 * Gives job `to` the next recorded steps of `from` after the ref `after`, a failed one as begun.
 * Answers the last ref of the part, `undefined` when it was the last part. Errors are SQLite's.
 */
export function copyStepsPart(db: SqliteDatabase, from: JobId, to: JobId, after: string): string | undefined {
  const steps = `FROM job_steps WHERE job_id = ? AND ${RECORDED_STEP_SQL} AND ref > ?`;
  const last = db.connection
    .prepare(`SELECT ref ${steps} ORDER BY ref LIMIT 1 OFFSET ?`)
    .get(from, after, STEPS_PER_COPY - 1);
  const end = last === undefined ? undefined : String(last.ref);
  db.connection
    .prepare(
      `INSERT INTO job_steps
         (job_id, seq, ref, operation_index, source, target, status, bytes, intent_json)
       SELECT ?, seq, ref, operation_index, source, target,
         CASE status WHEN 'failed' THEN 'started' ELSE status END, bytes, intent_json
       ${steps} ${end === undefined ? "" : "AND ref <= ?"}`,
    )
    .run(to, from, after, ...(end === undefined ? [] : [end]));
  return end;
}
