import type { SqliteDatabase } from "./sqlite-database.ts";

/** Steps a resumed or retried job is told about, as the index `job_steps_recorded` holds them. */
export const RECORDED_STEP_SQL =
  "(status IN ('started', 'done', 'skipped') OR (status = 'failed' AND intent_json IS NOT NULL))";

/**
 * Numbered schema migrations of `fdash.db` (brief 10.3, ADR-0018), applied in order at startup.
 * `MIGRATIONS[n]` takes the schema from version `n` to `n + 1`; `schema_meta` holds the version.
 * They are SQL kept in code (not separate files) so the built package needs no asset copying.
 * Never edit a released migration; add the next one.
 */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE jobs (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     status TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     label TEXT NOT NULL,
     plan_json TEXT,
     draft_json TEXT,
     task_json TEXT,
     progress_json TEXT NOT NULL,
     error_json TEXT,
     result_json TEXT,
     attempt INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     started_at INTEGER,
     finished_at INTEGER,
     expires_at INTEGER,
     step_ref_format INTEGER NOT NULL,
     not_resumable TEXT
   );
   CREATE INDEX jobs_owner ON jobs (owner_id, created_at);
   CREATE INDEX jobs_status ON jobs (status);
   CREATE TABLE job_steps (
     job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
     seq INTEGER NOT NULL,
     ref TEXT NOT NULL,
     operation_index INTEGER NOT NULL,
     source TEXT,
     target TEXT,
     status TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     error_code TEXT,
     PRIMARY KEY (job_id, ref)
   );
   CREATE INDEX job_steps_status ON job_steps (job_id, status);
   CREATE TABLE job_logs (
     job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
     ts INTEGER NOT NULL,
     level TEXT NOT NULL,
     message TEXT NOT NULL
   );
   CREATE INDEX job_logs_job ON job_logs (job_id, ts);`,
  // 1 -> 2: step paths in the Unix-like text form (ADR-0004, 2026-12-20): `media:/a` becomes
  // `/media/a`, `media:/` becomes `/media`. Only the root prefix changes; a root id has no `:`, so
  // the first `:` ends it, and a mount part (`//provider:/x`) stays as it is.
  `UPDATE job_steps SET source = ${unixPathSql("source")}, target = ${unixPathSql("target")};`,
  // 2 -> 3 (M5): reports of plugin tasks, removed with their job, and plugin key-value data
  // (ADR-0020: `scope` is `global` with an empty owner, or `user` with the owner's id).
  `CREATE TABLE job_reports (
     job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
     report_json TEXT NOT NULL
   );
   CREATE TABLE plugin_kv (
     plugin_id TEXT NOT NULL,
     scope TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     key TEXT NOT NULL,
     value_json TEXT NOT NULL,
     PRIMARY KEY (plugin_id, scope, owner_id, key)
   );`,
  // 3 -> 4: a failed job the user retried names its retry (owner decision 2026-12-21, domain
  // `markRetried`); older rows have none.
  `ALTER TABLE jobs ADD COLUMN retried_as TEXT;`,
  // 4 -> 5: a job's label is structured data (`label_json`, `label-codec.ts`; owner decision
  // 2026-12-21). Older rows keep their text in `label` and no `label_json`; they read as a text
  // label. Newer rows keep `label` empty unless the label is such a text.
  `ALTER TABLE jobs ADD COLUMN label_json TEXT;`,
  // 5 -> 6 (F-07): completed step refs are read in pages (keyset on `ref`); this partial index
  // serves them in order without reading failed steps.
  `CREATE INDEX job_steps_completed ON job_steps (job_id, ref) WHERE status IN ('done', 'skipped');`,
  // 6 -> 7: steps are recorded before they begin (`started`, with what they were about to do in
  // `intent_json`), and a resume reads them with the done and skipped ones.
  `ALTER TABLE job_steps ADD COLUMN intent_json TEXT;
   DROP INDEX job_steps_completed;
   CREATE INDEX job_steps_recorded ON job_steps (job_id, ref)
     WHERE status IN ('started', 'done', 'skipped');`,
  // 7 -> 8: a step that failed keeps its `intent_json`, so a retry can prove what it did before.
  `DROP INDEX job_steps_recorded;
   CREATE INDEX job_steps_recorded ON job_steps (job_id, ref) WHERE ${RECORDED_STEP_SQL};`,
  // 8 -> 9: temporary files of ended jobs that could not be removed yet. They outlive their job, so
  // the table does not refer to it.
  `CREATE TABLE job_left_files (
     job_id TEXT NOT NULL,
     path TEXT NOT NULL,
     PRIMARY KEY (job_id, path)
   );`,
  // 9 -> 10: jobs whose folders are still to be searched for temporary files, because the search was
  // cut off. The places come from the job's plan, so the mark goes with the job.
  `CREATE TABLE job_unsearched (
     job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE
   );`,
];

/** SQL rewriting a step path column from `rootId:/rest` to `/rootId/rest`; other values stay. */
function unixPathSql(column: string): string {
  const colon = `instr(${column}, ':')`;
  const rest = `substr(${column}, ${colon} + 1)`;
  return `CASE WHEN ${column} GLOB '[a-z0-9]*:/*'
    THEN '/' || substr(${column}, 1, ${colon} - 1) || CASE WHEN ${rest} = '/' THEN '' ELSE ${rest} END
    ELSE ${column} END`;
}

/** Brings the schema to the latest version; a database newer than this build is refused. */
export function migrate(db: SqliteDatabase): void {
  db.connection.exec("CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)");
  const row = db.connection.prepare("SELECT version FROM schema_meta").get();
  let version = row === undefined ? 0 : Number(row.version);
  if (row === undefined) db.connection.prepare("INSERT INTO schema_meta (version) VALUES (0)").run();
  if (version > MIGRATIONS.length) {
    throw new Error(
      `fdash.db has schema version ${version}, newer than this fdash build reads (${MIGRATIONS.length})`,
    );
  }
  for (; version < MIGRATIONS.length; version += 1) {
    const sql = MIGRATIONS[version];
    if (sql === undefined) break;
    db.transaction(() => {
      db.connection.exec(sql);
      db.connection.prepare("UPDATE schema_meta SET version = ?").run(version + 1);
    });
  }
}
