import { join } from "node:path";
import { createPluginTaskJob, type JobId, OWNER_USER_ID, type UserId, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { decodeColumn, RESULT_FORMAT, TASK_FORMAT } from "./job-codec.ts";
import { SqliteDatabase } from "./sqlite-database.ts";
import { SqliteJobRepository } from "./sqlite-job-repository.ts";
import { SqlitePluginKvStore } from "./sqlite-plugin-kv-store.ts";

const REPORT = {
  title: "SHA-256",
  columns: [
    { id: "name", title: "Name", kind: "text" as const },
    { id: "size", title: "Size", kind: "number" as const },
  ],
  rows: [
    { name: "a.txt", size: 1 },
    { name: "b.txt", size: null },
  ],
};

describe("plugin data in SQLite (M5)", () => {
  let temp: TempDir;
  let db: SqliteDatabase;

  beforeEach(() => {
    temp = createTempDir("sqlite-plugin-data");
    db = SqliteDatabase.open(join(temp.path, "fdash.db"));
  });
  afterEach(() => {
    db.close();
    temp.remove();
  });

  it("deletes every entry of one plugin in every scope, and only that plugin's", async () => {
    const kv = new SqlitePluginKvStore(db);
    const user = { kind: "user", ownerId: OWNER_USER_ID } as const;
    unwrap(await kv.set("movies", user, "a", 1));
    unwrap(await kv.set("movies", { kind: "global" }, "b", 2));
    unwrap(await kv.set("other", { kind: "global" }, "b", 3));
    unwrap(await kv.deletePlugin("movies"));
    expect(unwrap(await kv.list("movies", user))).toEqual([]);
    expect(unwrap(await kv.list("movies", { kind: "global" }))).toEqual([]);
    expect(unwrap(await kv.get("other", { kind: "global" }, "b"))).toBe(3);
  });

  it("keeps plugin key-value data apart per plugin, scope and owner, after a reopen", async () => {
    const kv = new SqlitePluginKvStore(db);
    const user = { kind: "user", ownerId: OWNER_USER_ID } as const;
    unwrap(await kv.set("checksum", user, "last", { algorithm: "sha256", n: 2 }));
    unwrap(await kv.set("checksum", { kind: "global" }, "last", "global"));
    unwrap(await kv.set("checksum", user, "a%_", 1));
    unwrap(await kv.set("other", user, "last", "other plugin"));
    db.close();
    db = SqliteDatabase.open(join(temp.path, "fdash.db"));
    const reopened = new SqlitePluginKvStore(db);
    expect(unwrap(await reopened.get("checksum", user, "last"))).toEqual({ algorithm: "sha256", n: 2 });
    expect(unwrap(await reopened.get("checksum", { kind: "global" }, "last"))).toBe("global");
    expect(
      unwrap(await reopened.get("checksum", { kind: "user", ownerId: "bob" as UserId }, "last")),
    ).toBeUndefined();
    expect(unwrap(await reopened.list("checksum", user))).toEqual(["a%_", "last"]);
    expect(unwrap(await reopened.list("checksum", user, "a%"))).toEqual(["a%_"]);
    unwrap(await reopened.delete("checksum", user, "last"));
    expect(unwrap(await reopened.get("checksum", user, "last"))).toBeUndefined();
  });

  it("stores a task's report and removes it with its job", async () => {
    const jobs = new SqliteJobRepository(db);
    const job = createPluginTaskJob({
      id: "job-1" as JobId,
      ownerId: OWNER_USER_ID,
      task: { pluginId: "checksum", taskName: "hash", input: { files: 2 }, pluginVersion: "1.2.0" },
      label: { kind: "plugin", pluginId: "checksum", title: "Hash" },
      now: 1,
    });
    unwrap(
      await jobs.save({ ...job, status: "succeeded", result: { report: { title: "SHA-256", rows: 2 } } }),
    );
    const missing = await jobs.report(job.id);
    expect(missing.ok ? undefined : missing.error.code).toBe("NOT_FOUND");
    unwrap(await jobs.saveReport(job.id, REPORT));
    expect(unwrap(await jobs.report(job.id))).toEqual(REPORT);
    const stored = unwrap(await jobs.get(job.id));
    expect(stored.task?.pluginVersion).toBe("1.2.0");
    expect(stored.result).toEqual({ report: { title: "SHA-256", rows: 2 } });
    unwrap(await jobs.delete(job.id));
    const gone = await jobs.report(job.id);
    expect(gone.ok ? undefined : gone.error.code).toBe("NOT_FOUND");
  });

  it("decodes a task and a result stored before version 2", () => {
    const task = decodeColumn(
      TASK_FORMAT,
      '{"schemaVersion":1,"pluginId":"p","taskName":"t","input":{"a":1}}',
    );
    expect(task).toEqual({
      ok: true,
      value: { pluginId: "p", taskName: "t", input: { a: 1 }, pluginVersion: "" },
    });
    const result = decodeColumn(RESULT_FORMAT, '{"schemaVersion":1,"planId":"plan-1","itemsSkipped":2}');
    expect(result).toEqual({ ok: true, value: { planId: "plan-1", itemsSkipped: 2 } });
  });
});
