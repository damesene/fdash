import type { LeftFiles } from "@fdash-app/application";
import { type JobId, VfsPath } from "@fdash-app/domain";
import type { SqliteDatabase } from "./sqlite-database.ts";

/** The table of temporary files that ended jobs could not remove yet. Errors are SQLite's. */

export function saveLeftFiles(db: SqliteDatabase, { jobId, files }: LeftFiles): void {
  const insert = db.connection.prepare("INSERT OR IGNORE INTO job_left_files (job_id, path) VALUES (?, ?)");
  db.transaction(() => {
    for (const file of files) insert.run(jobId, file.toString());
  });
}

export function readLeftFiles(db: SqliteDatabase): LeftFiles[] {
  const byJob = new Map<JobId, VfsPath[]>();
  for (const row of db.connection
    .prepare("SELECT job_id, path FROM job_left_files ORDER BY job_id, path")
    .all()) {
    const path = VfsPath.parseText(String(row.path));
    if (!path.ok) continue;
    const files = byJob.get(row.job_id as JobId) ?? [];
    files.push(path.value);
    byJob.set(row.job_id as JobId, files);
  }
  return [...byJob].map(([jobId, files]) => ({ jobId, files }));
}

export function forgetLeftFiles(db: SqliteDatabase, jobIds: readonly JobId[]): void {
  const remove = db.connection.prepare("DELETE FROM job_left_files WHERE job_id = ?");
  db.transaction(() => {
    for (const id of jobIds) remove.run(id);
  });
}
