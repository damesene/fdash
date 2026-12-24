import type { LeftFiles } from "@fdash-app/application";
import { type JobId, VfsPath } from "@fdash-app/domain";
import type { SqliteDatabase } from "./sqlite-database.ts";

/** The tables of temporary files that ended jobs could not remove yet. Errors are SQLite's. */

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

/** Only jobs that are stored: one deleted meanwhile has no plan to search by. */
export function markUnsearched(db: SqliteDatabase, jobIds: readonly JobId[]): void {
  const insert = db.connection.prepare(
    "INSERT OR IGNORE INTO job_unsearched (job_id) SELECT id FROM jobs WHERE id = ?",
  );
  db.transaction(() => {
    for (const id of jobIds) insert.run(id);
  });
}

export function readUnsearched(db: SqliteDatabase): JobId[] {
  return db.connection
    .prepare("SELECT job_id FROM job_unsearched")
    .all()
    .map((row) => row.job_id as JobId);
}

export function clearUnsearched(db: SqliteDatabase, jobIds: readonly JobId[]): void {
  const remove = db.connection.prepare("DELETE FROM job_unsearched WHERE job_id = ?");
  db.transaction(() => {
    for (const id of jobIds) remove.run(id);
  });
}
