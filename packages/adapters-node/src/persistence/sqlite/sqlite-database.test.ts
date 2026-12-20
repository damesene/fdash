import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { SqliteDatabase } from "./sqlite-database.ts";

/**
 * Probe (ADR-0005): `node:sqlite` in the chosen Node version. WAL, rollback on failure, and the
 * cost of recording many job steps in batches, as M3 will do.
 */

const STEPS_TABLE = `
  CREATE TABLE job_steps (
    job_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    ref TEXT NOT NULL,
    status TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    PRIMARY KEY (job_id, ref)
  );
  CREATE INDEX job_steps_status ON job_steps (job_id, status);
`;

describe("SqliteDatabase (probe)", () => {
  let dir: TempDir;
  let db: SqliteDatabase;

  beforeEach(() => {
    dir = createTempDir("sqlite");
    db = SqliteDatabase.open(join(dir.path, "fdash.db"));
    db.connection.exec(STEPS_TABLE);
  });

  afterEach(() => {
    db.close();
    dir.remove();
  });

  it("opens in WAL mode with foreign keys and a busy timeout", () => {
    expect(db.pragma("journal_mode")).toBe("wal");
    expect(db.pragma("foreign_keys")).toBe(1);
    expect(db.pragma("busy_timeout")).toBe(5000);
  });

  it("rolls back a transaction that throws", () => {
    const insert = db.connection.prepare("INSERT INTO job_steps VALUES (?, ?, ?, ?, ?)");
    expect(() =>
      db.transaction(() => {
        insert.run("job", 1, "0:a", "done", 1);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(db.connection.prepare("SELECT COUNT(*) AS n FROM job_steps").get()).toEqual({ n: 0 });
  });

  it("is idempotent per (job, ref) with upserts", () => {
    const upsert = db.connection.prepare(
      "INSERT INTO job_steps VALUES (?, ?, ?, ?, ?) ON CONFLICT (job_id, ref) DO UPDATE SET status = excluded.status",
    );
    db.transaction(() => {
      upsert.run("job", 1, "0:a", "failed", 0);
      upsert.run("job", 2, "0:a", "done", 5);
    });
    expect(db.connection.prepare("SELECT status FROM job_steps").all()).toEqual([{ status: "done" }]);
  });
});
