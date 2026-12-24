/**
 * Saves a step that ended. A failed one keeps what it was about to do, so a retry can prove what it
 * did; so does a done one without a source item, whose result can be compared with nothing else.
 */
export const SAVE_STEP_SQL = `INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes, error_code)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (job_id, ref) DO UPDATE SET seq = excluded.seq, source = excluded.source,
    target = excluded.target, status = excluded.status, bytes = excluded.bytes,
    error_code = excluded.error_code,
    intent_json = CASE WHEN excluded.status = 'failed'
      OR (excluded.status = 'done' AND excluded.source IS NULL) THEN intent_json ELSE NULL END`;

/** Saves a step about to begin; it replaces what was recorded of the step before. */
export const SAVE_INTENT_SQL = `INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes, intent_json)
  VALUES (?, 0, ?, ?, ?, ?, 'started', 0, ?)
  ON CONFLICT (job_id, ref) DO UPDATE SET seq = 0, source = excluded.source,
    target = excluded.target, status = 'started', bytes = 0, error_code = NULL,
    intent_json = excluded.intent_json`;
