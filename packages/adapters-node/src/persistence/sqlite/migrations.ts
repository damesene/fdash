import type { SqliteDatabase } from "./sqlite-database.ts";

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
];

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
