import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { SqliteDatabase } from "./sqlite-database.ts";

/**
 * Probe (ADR-0005), timing part: the cost of recording many job steps in batches, as M3 will do.
 * It runs in the serial perf run (vitest.perf.config.ts, docs/testing.md).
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

describe("SqliteDatabase (probe, timing)", () => {
  let dir: TempDir;
  let db: SqliteDatabase;

  beforeEach(() => {
    dir = createTempDir("sqlite-perf");
    db = SqliteDatabase.open(join(dir.path, "fdash.db"));
    db.connection.exec(STEPS_TABLE);
  });

  afterEach(() => {
    db.close();
    dir.remove();
  });

  it("records 20,000 steps in batches of 500 quickly enough for progress reporting", () => {
    const insert = db.connection.prepare("INSERT INTO job_steps VALUES (?, ?, ?, ?, ?)");
    const started = performance.now();
    for (let batch = 0; batch < 40; batch += 1) {
      db.transaction(() => {
        for (let i = 0; i < 500; i += 1) {
          const seq = batch * 500 + i;
          insert.run("job", seq, `0:dir/file-${seq}`, "done", 4096);
        }
      });
    }
    const elapsedMs = performance.now() - started;
    expect(db.connection.prepare("SELECT COUNT(*) AS n FROM job_steps").get()).toEqual({ n: 20_000 });
    // Generous bound so slow CI machines pass; the measured value goes into ADR-0005.
    expect(elapsedMs).toBeLessThan(5000);
    // biome-ignore lint/suspicious/noConsole: the probe reports its measurement for ADR-0005.
    console.info(`[probe] 20,000 steps in 40 transactions: ${elapsedMs.toFixed(0)} ms`);
  });
});
