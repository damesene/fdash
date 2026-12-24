import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import {
  createDownloadJob,
  createPlan,
  createPlanJob,
  createUploadJob,
  domainError,
  type Entry,
  type EntryName,
  entryNameFromBytes,
  type IntendedStep,
  type Job,
  type JobId,
  type JobStep,
  type PlanId,
  parseEntryName,
  type StepIntent,
  type StepRef,
  stepLanded,
  stepRef,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { STEPS_PER_COPY } from "./copied-steps.ts";
import { MIGRATIONS, RECORDED_STEP_SQL } from "./migrations.ts";
import { SqliteDatabase } from "./sqlite-database.ts";
import { MAX_LOG_LINES_PER_JOB, SqliteJobRepository } from "./sqlite-job-repository.ts";

const alice = "alice" as UserId;
const bob = "bob" as UserId;
// A name that is not UTF-8 must survive storage unchanged (G15).
const byteName = unwrap(entryNameFromBytes(new Uint8Array([0x62, 0xff])));

function planJob(id: string, ownerId = alice, now = 1): Job {
  const plan = createPlan({
    id: `plan-${id}` as PlanId,
    title: "Mixed",
    origin: { kind: "core" },
    operations: [
      { type: "copy", from: p("/media/a.txt"), to: p("/backup/a.txt") },
      { type: "rename", path: p("/media/b"), newName: byteName },
      { type: "writeFile", path: p("/media/x.nfo"), content: new Uint8Array([1, 2, 3]) },
      { type: "delete", path: p("/media/old").child(byteName) },
    ],
    conflictPolicy: "rename",
  });
  return createPlanJob({ id: id as JobId, ownerId, plan, now });
}

describe("SqliteJobRepository", () => {
  let temp: TempDir;
  let db: SqliteDatabase;
  let repository: SqliteJobRepository;
  const file = () => join(temp.path, "fdash.db");

  beforeEach(() => {
    temp = createTempDir("sqlite-jobs");
    db = SqliteDatabase.open(file());
    repository = new SqliteJobRepository(db);
  });

  afterEach(() => {
    db.close();
    temp.remove();
  });

  it("stores a job and reads it back equal, names that are not UTF-8 included, after a reopen", async () => {
    const job: Job = {
      ...planJob("j1"),
      status: "failed",
      startedAt: 2,
      finishedAt: 3,
      progress: {
        phase: "working",
        bytesDone: 5,
        bytesTotal: 9,
        itemsDone: 1,
        currentItem: p("/media/a.txt"),
      },
      error: domainError("NO_SPACE", "The target is full", { needed: 10 }),
      result: { itemsSkipped: 2, warnings: ["a link was skipped"] },
    };
    unwrap(await repository.save(job));
    db.close();
    db = SqliteDatabase.open(file());
    repository = new SqliteJobRepository(db);
    const read = unwrap(await repository.get(job.id));
    expect(read).toEqual(job);
    const rename = read.plan?.operations[1];
    expect(rename?.type === "rename" && rename.newName).toBe(byteName);
    const raw = db.connection.prepare("SELECT plan_json FROM jobs WHERE id = ?").get(job.id);
    expect(String(raw?.plan_json)).not.toMatch(/[\uDC80-\uDCFF]/);
  });

  it("never stores that a job waits for the startup cleanup (live state of one run)", async () => {
    const job: Job = {
      ...planJob("j1"),
      status: "running",
      startedAt: 2,
      progress: { phase: "scanning", waiting: true, bytesDone: 0, itemsDone: 0 },
    };
    unwrap(await repository.save(job));
    expect(unwrap(await repository.get(job.id)).progress).toEqual({
      phase: "scanning",
      bytesDone: 0,
      itemsDone: 0,
    });
  });

  it("keeps the files a job left behind after the job is removed, until they are forgotten", async () => {
    unwrap(await repository.save(planJob("j1")));
    const files = [p("/media/out/.fdash-partial-j1-1"), p("/media/out/.fdash-partial-j1-2")];
    unwrap(await repository.saveLeftFiles({ jobId: "j1" as JobId, files }));
    unwrap(await repository.saveLeftFiles({ jobId: "j2" as JobId, files: files.slice(0, 1) }));
    unwrap(await repository.delete("j1" as JobId));
    const paths = async () =>
      unwrap(await repository.leftFiles()).map((left) => [left.jobId, left.files.map(String)]);
    expect(await paths()).toEqual([
      ["j1", files.map(String)],
      ["j2", files.slice(0, 1).map(String)],
    ]);
    unwrap(await repository.forgetLeftFiles(["j1" as JobId]));
    expect((await paths()).map(([id]) => id)).toEqual(["j2"]);
  });

  it("keeps the mark of a job still to be searched until it is cleared or the job is removed", async () => {
    const ids = ["j1", "j2", "j3"] as JobId[];
    for (const id of ids) unwrap(await repository.save(planJob(id)));
    unwrap(await repository.markUnsearched([...ids, "unknown" as JobId]));
    unwrap(await repository.markUnsearched(ids.slice(0, 1)));
    // Saving the job again, as when it is resumed and ends, does not lose it.
    unwrap(await repository.save({ ...planJob("j1"), status: "queued" }));
    expect([...unwrap(await repository.unsearchedJobs())].sort()).toEqual(ids);
    unwrap(await repository.clearUnsearched(ids.slice(1, 2)));
    unwrap(await repository.delete("j3" as JobId));
    expect(unwrap(await repository.unsearchedJobs())).toEqual(["j1"]);
  });

  it("updates a job in place and filters lists by owner and status, newest first", async () => {
    unwrap(await repository.save(planJob("j1", alice, 1)));
    unwrap(await repository.save(planJob("j2", bob, 2)));
    unwrap(await repository.save(planJob("j3", alice, 3)));
    unwrap(await repository.save({ ...planJob("j1", alice, 1), status: "running", startedAt: 4 }));
    const ids = async (filter: Parameters<typeof repository.list>[0]) =>
      unwrap(await repository.list(filter)).map((job) => job.id);
    expect(await ids({ owner: { id: alice } })).toEqual(["j3", "j1"]);
    expect(await ids({ owner: "all", statuses: ["running"] })).toEqual(["j1"]);
    expect(await ids({ owner: "all", limit: 1 })).toEqual(["j3"]);
    expect(await ids({ owner: "all", statuses: [] })).toEqual([]);
    expect(unwrap(await repository.get("j1" as JobId)).startedAt).toBe(4);
    const missing = await repository.get("nope" as JobId);
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
  });

  it("pages the completed steps of a large job by keyset, on the index, without sorting (F-07)", async () => {
    const job = planJob("big");
    unwrap(await repository.save(job));
    const total = 100_000;
    const batch: JobStep[] = [];
    for (let index = 0; index < total; index += 1) {
      const name = unwrap(parseEntryName(`f${index}`));
      batch.push({
        seq: index,
        operationIndex: 0,
        ref: stepRef(0, [name]),
        // Every hundredth step failed: it is not completed and never in a page.
        status: index % 100 === 0 ? "failed" : "done",
        bytes: 1,
      });
      if (batch.length === 10_000) unwrap(await repository.saveSteps(job.id, batch.splice(0)));
    }
    unwrap(await repository.saveSteps(job.id, batch.splice(0)));
    const plan = db.connection
      .prepare(
        `EXPLAIN QUERY PLAN SELECT ref FROM job_steps
           WHERE job_id = ? AND ${RECORDED_STEP_SQL} AND ref > ? ORDER BY ref LIMIT ?`,
      )
      .all("big", "", 10)
      .map((row) => String(row.detail));
    expect(plan.join(" ")).toContain("job_steps_recorded");
    expect(plan.join(" ")).not.toContain("TEMP B-TREE");

    let after: StepRef | undefined;
    let count = 0;
    let previous = "";
    for (;;) {
      const page = unwrap(
        await repository.recordedSteps(job.id, {
          limit: 1000,
          ...(after === undefined ? {} : { after }),
        }),
      );
      for (const { ref } of page.steps) {
        expect(ref > previous).toBe(true);
        previous = ref;
      }
      count += page.steps.length;
      after = page.steps.at(-1)?.ref;
      if (!page.more) break;
      expect(page.steps).toHaveLength(1000);
    }
    expect(count).toBe(total - total / 100);
  });

  it("records steps idempotently per ref and returns the completed ones for a resume", async () => {
    const job = planJob("j1");
    unwrap(await repository.save(job));
    const target = p("/backup").child(byteName);
    const step = (seq: number, name: string, status: JobStep["status"]): JobStep => ({
      seq,
      operationIndex: 0,
      ref: stepRef(0, [unwrap(parseEntryName(name))]),
      status,
      bytes: 10,
      source: p(`/media/${name}`),
      target,
    });
    unwrap(await repository.saveSteps(job.id, [step(1, "a", "failed"), step(2, "b", "done")]));
    unwrap(await repository.saveSteps(job.id, [step(3, "a", "done"), step(4, "c", "skipped")]));
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 10 }))).toEqual({
      steps: [
        { ref: "0:a", status: "done", target },
        { ref: "0:b", status: "done", target },
        { ref: "0:c", status: "skipped" },
      ],
      more: false,
    });
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 2 }))).toEqual({
      steps: [
        { ref: "0:a", status: "done", target },
        { ref: "0:b", status: "done", target },
      ],
      more: true,
    });
    expect(unwrap(await repository.recordedSteps(job.id, { after: "0:b" as StepRef, limit: 2 }))).toEqual({
      steps: [{ ref: "0:c", status: "skipped" }],
      more: false,
    });
    const whole: JobStep = { seq: 5, operationIndex: 1, ref: stepRef(1, []), status: "done", bytes: 0 };
    unwrap(await repository.saveSteps(job.id, [whole]));
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 1, wholeOperations: true }))).toEqual({
      steps: [{ ref: "1:", status: "done" }],
      more: false,
    });
    const steps = unwrap(await repository.steps(job.id));
    expect(steps).toHaveLength(4);
    expect(steps.find((item) => item.ref === "0:a")).toMatchObject({ seq: 3, status: "done" });
    expect(steps[0]?.target?.equals(p("/backup").child(byteName))).toBe(true);
  });

  it("keeps what a step was about to do until the step ends", async () => {
    const job = planJob("j1");
    unwrap(await repository.save(job));
    const ref = stepRef(0, []);
    const target = p("/backup").child(byteName);
    const intent: StepIntent = {
      source: { kind: "file", size: 10, mtimeMs: 5, identity: "local:1:2", born: "1734990000123456789" },
      lookalike: true,
      copied: true,
      weak: true,
    };
    const intended = { operationIndex: 0, ref, source: p("/media/a"), target, intent };
    unwrap(await repository.saveIntents(job.id, [intended]));
    const begun = unwrap(await repository.recordedSteps(job.id, { limit: 10 }));
    expect(begun).toEqual({ steps: [{ ref, status: "started", target, intent }], more: false });
    // Not a finished step yet, so the job's steps do not show it.
    expect(unwrap(await repository.steps(job.id))).toEqual([]);

    // An intent of another version or a damaged one proves nothing.
    db.connection.prepare("UPDATE job_steps SET intent_json = ?").run("{}");
    const [damaged] = unwrap(await repository.recordedSteps(job.id, { limit: 10 })).steps;
    const same: Entry = { path: target, name: byteName, isHidden: false, ...intent.source };
    expect(damaged?.status === "started" && stepLanded(damaged.intent, same, undefined)).toBe(false);

    // A step that failed keeps it for a retry, and shows as failed.
    unwrap(await repository.saveIntents(job.id, [intended]));
    const failed: JobStep = {
      seq: 1,
      operationIndex: 0,
      ref,
      status: "failed",
      bytes: 0,
      target,
      errorCode: "PERMISSION_DENIED",
    };
    unwrap(await repository.saveSteps(job.id, [failed]));
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 10 }))).toEqual(begun);
    expect(unwrap(await repository.steps(job.id))).toEqual([failed]);

    const done: JobStep = { seq: 1, operationIndex: 0, ref, status: "done", bytes: 10, target };
    unwrap(await repository.saveSteps(job.id, [done]));
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 10 })).steps).toEqual([
      // It has no source its result could be compared with later, so what it wrote stays recorded.
      { ref, status: "done", target, intent },
    ]);
    expect(unwrap(await repository.steps(job.id))).toEqual([done]);
    unwrap(await repository.saveIntents(job.id, [intended]));
    unwrap(await repository.saveSteps(job.id, [{ ...done, source: p("/media/a") }]));
    expect(unwrap(await repository.recordedSteps(job.id, { limit: 10 })).steps).toEqual([
      { ref, status: "done", target },
    ]);
  });

  it("gives a retry every step a resume would read", async () => {
    const [from, to] = ["j1" as JobId, "j2" as JobId];
    unwrap(await repository.save(planJob(from)));
    const intended = (index: number): IntendedStep => ({
      operationIndex: index,
      ref: stepRef(index, []),
      source: p(`/media/${index}`),
      target: p(`/media/out/${index}`),
      intent: { source: { kind: "file", size: 1, mtimeMs: 5 } },
    });
    const ended = (index: number, status: "done" | "skipped" | "failed") =>
      ({ seq: index + 1, operationIndex: index, ref: stepRef(index, []), status, bytes: 7 }) as const;
    unwrap(await repository.saveIntents(from, [intended(2), intended(3)]));
    unwrap(
      await repository.saveSteps(from, [
        ended(0, "done"),
        ended(1, "skipped"),
        ended(3, "failed"),
        ended(4, "failed"),
      ]),
    );
    // Without the job itself nothing is stored.
    expect((await repository.copyRecordedSteps(from, to)).ok).toBe(false);
    unwrap(await repository.save(planJob(to)));
    unwrap(await repository.copyRecordedSteps(from, to));
    const page = unwrap(await repository.recordedSteps(to, { limit: 10 }));
    expect(page).toEqual(unwrap(await repository.recordedSteps(from, { limit: 10 })));
    expect(page.steps.map((step) => step.status)).toEqual(["done", "skipped", "started", "started"]);
    // A begun step is no ended one of the new job.
    expect(unwrap(await repository.steps(to)).map((step) => step.status)).toEqual(["done", "skipped"]);
  });

  it("gives a retry the steps of a large job in parts", async () => {
    const [from, to] = ["j1" as JobId, "j2" as JobId];
    for (const id of [from, to]) unwrap(await repository.save(planJob(id)));
    for (const count of [STEPS_PER_COPY, STEPS_PER_COPY * 2 + 1]) {
      const steps = Array.from({ length: count }, (_, index) => ({
        seq: index,
        operationIndex: 0,
        ref: `0:${index}` as StepRef,
        status: "done" as const,
        bytes: 1,
      }));
      unwrap(await repository.saveSteps(from, steps));
      unwrap(await repository.copyRecordedSteps(from, to));
      expect(unwrap(await repository.steps(to))).toEqual(unwrap(await repository.steps(from)));
      unwrap(await repository.delete(to));
      unwrap(await repository.save(planJob(to)));
    }
  });

  it("keeps the newest log lines per job and removes steps and logs with the job", async () => {
    const job = planJob("j1");
    unwrap(await repository.save(job));
    const entries = Array.from({ length: MAX_LOG_LINES_PER_JOB + 5 }, (_, index) => ({
      ts: index,
      level: "info" as const,
      message: `line ${index}`,
    }));
    unwrap(await repository.appendLogs(job.id, entries));
    const logs = unwrap(await repository.logs(job.id));
    expect(logs).toHaveLength(MAX_LOG_LINES_PER_JOB);
    expect(logs[0]?.message).toBe("line 5");
    unwrap(
      await repository.saveSteps(job.id, [
        { seq: 1, operationIndex: 0, ref: stepRef(0, []), status: "done", bytes: 0 },
      ]),
    );
    unwrap(await repository.delete(job.id));
    expect(unwrap(await repository.logs(job.id))).toEqual([]);
    expect(unwrap(await repository.steps(job.id))).toEqual([]);
    expect((await repository.delete(job.id)).ok).toBe(false);
  });

  it("prunes old finished jobs only, never drafts (they expire through the scheduler)", async () => {
    unwrap(await repository.save({ ...planJob("old"), status: "succeeded", finishedAt: 10 }));
    unwrap(
      await repository.save({
        ...planJob("new"),
        status: "failed",
        finishedAt: 100,
        error: domainError("IO_ERROR", "x"),
      }),
    );
    unwrap(await repository.save({ ...planJob("queued"), status: "queued" }));
    for (const status of ["running", "waitingInput", "cancelling", "interrupted"] as const) {
      unwrap(await repository.save({ ...planJob(status, alice, 1), status, startedAt: 1 }));
    }
    const { plan: _plan, ...noPlan } = planJob("draft", alice, 5);
    unwrap(
      await repository.save({
        ...noPlan,
        status: "draft",
        draft: { kind: "transfer", mode: "copy", sources: [p("/media/a.txt")] },
      }),
    );
    expect(unwrap(await repository.prune({ finishedBefore: 50 }))).toBe(1);
    expect(
      unwrap(await repository.list({ owner: "all" }))
        .map((job) => job.id)
        .sort(),
    ).toEqual(["cancelling", "draft", "interrupted", "new", "queued", "running", "waitingInput"]);
  });

  it("marks a job whose stored plan cannot be read, or whose steps use another format, as not resumable", async () => {
    unwrap(await repository.save({ ...planJob("corrupt"), status: "interrupted" }));
    unwrap(await repository.save({ ...planJob("newer"), status: "interrupted" }));
    unwrap(await repository.save({ ...planJob("steps"), status: "interrupted" }));
    db.connection.prepare("UPDATE jobs SET plan_json = '{ broken' WHERE id = 'corrupt'").run();
    db.connection.prepare(`UPDATE jobs SET plan_json = '{"schemaVersion": 9}' WHERE id = 'newer'`).run();
    db.connection.prepare("UPDATE jobs SET step_ref_format = 0 WHERE id = 'steps'").run();
    const corrupt = unwrap(await repository.get("corrupt" as JobId));
    expect(corrupt.plan).toBeUndefined();
    expect(corrupt.notResumable?.reason).toMatch(/job-plan/);
    expect(unwrap(await repository.get("newer" as JobId)).notResumable?.reason).toMatch(/newer/);
    expect(unwrap(await repository.get("steps" as JobId)).notResumable?.reason).toMatch(/format 0/);
  });

  it("keeps an unreadable plan and does not store the derived reason when the job is saved again", async () => {
    const original = { ...planJob("corrupt"), status: "running" as const, startedAt: 1 };
    unwrap(await repository.save(original));
    const good = db.connection.prepare("SELECT plan_json FROM jobs WHERE id = 'corrupt'").get() as {
      plan_json: string;
    };
    db.connection.prepare(`UPDATE jobs SET plan_json = '{"schemaVersion": 9}' WHERE id = 'corrupt'`).run();
    const read = unwrap(await repository.get("corrupt" as JobId));
    expect(read.notResumable).toBeDefined();
    // Startup marks it interrupted; the save must not drop the stored plan text.
    unwrap(await repository.save({ ...read, status: "interrupted" }));
    expect(
      db.connection.prepare("SELECT plan_json, not_resumable FROM jobs WHERE id = 'corrupt'").get(),
    ).toEqual({
      plan_json: '{"schemaVersion": 9}',
      not_resumable: null,
    });
    // A build that reads the plan again (simulated by restoring readable text) can resume the job.
    db.connection.prepare("UPDATE jobs SET plan_json = ? WHERE id = 'corrupt'").run(good.plan_json);
    const repaired = unwrap(await repository.get("corrupt" as JobId));
    expect(repaired).toMatchObject({ status: "interrupted", plan: original.plan });
    expect(repaired.notResumable).toBeUndefined();
    // An explicit reason (not derived from the row) is stored.
    unwrap(await repository.save({ ...repaired, notResumable: { reason: "its plugin is gone" } }));
    expect(unwrap(await repository.get("corrupt" as JobId)).notResumable?.reason).toBe("its plugin is gone");
  });

  it("reads steps written in the old text form after migrating a version 1 database (2026-12-20)", async () => {
    const oldFile = join(temp.path, "v1.db");
    const old = SqliteDatabase.open(oldFile);
    old.connection.exec(
      "CREATE TABLE schema_meta (version INTEGER NOT NULL); INSERT INTO schema_meta VALUES (1)",
    );
    old.connection.exec(MIGRATIONS[0] ?? "");
    old.connection
      .prepare(
        `INSERT INTO jobs (id, kind, status, owner_id, label, progress_json, attempt, created_at, step_ref_format)
         VALUES ('j1', 'plan', 'interrupted', 'alice', 'Copy', '{}', 1, 1, 1)`,
      )
      .run();
    const insert = old.connection.prepare(
      "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes) VALUES ('j1', ?, ?, 0, ?, ?, 'done', 0)",
    );
    insert.run(1, "0:a", "media:/a%3Ab", "backup:/");
    insert.run(2, "0:b", "media:/a.zip//acme-zip.zip:/x/b", null);
    insert.run(3, "0:c", "/media/c", "work-2:/d/e");
    const migrated = new SqliteJobRepository(old);
    const steps = unwrap(await migrated.steps("j1" as JobId));
    expect(steps.map((step) => [step.source?.toString(), step.target?.toString()])).toEqual([
      ["/media/a%3Ab", "/backup"],
      ["/media/a.zip//acme-zip.zip:/x/b", undefined],
      ["/media/c", "/work-2/d/e"],
    ]);
    expect(steps[0]?.source?.segments).toEqual(["a:b"]);
    old.close();
  });

  it("reads a job of a version 3 database without a retry and keeps a retry from now on", async () => {
    const oldFile = join(temp.path, "v3.db");
    const old = SqliteDatabase.open(oldFile);
    old.connection.exec(
      "CREATE TABLE schema_meta (version INTEGER NOT NULL); INSERT INTO schema_meta VALUES (3)",
    );
    for (const sql of MIGRATIONS.slice(0, 3)) old.connection.exec(sql);
    old.connection
      .prepare(
        `INSERT INTO jobs (id, kind, status, owner_id, label, progress_json, attempt, created_at, step_ref_format)
         VALUES ('j1', 'plan', 'failed', 'alice', 'Copy', '{}', 1, 1, 1)`,
      )
      .run();
    const migrated = new SqliteJobRepository(old);
    const job = unwrap(await migrated.get("j1" as JobId));
    expect(job.status).toBe("failed");
    expect(job.retriedAs).toBeUndefined();
    unwrap(await migrated.save({ ...job, retriedAs: "j2" as JobId }));
    expect(unwrap(await migrated.get("j1" as JobId)).retriedAs).toBe("j2");
    old.close();
  });

  it("stores every kind of label structured, names that are not UTF-8 included", async () => {
    const labels: Job["label"][] = [
      { kind: "copy", items: { names: [byteName], count: 1 } },
      { kind: "move", items: { names: ["a" as EntryName, byteName], count: 12 }, target: p("/backup/x") },
      { kind: "delete", items: { names: [], count: 3 } },
      { kind: "rename", items: { names: ["a.txt" as EntryName], count: 1 }, newName: byteName },
      { kind: "newFolder", items: { names: ["new" as EntryName], count: 1 }, target: p("/media") },
      { kind: "plugin", pluginId: "archive-zip", commandId: "archive-zip.unpack", title: "Unpack a.zip" },
      { kind: "plugin", pluginId: "checksum", title: "SHA-256", items: { names: [], count: 2 } },
      {
        kind: "upload",
        items: { names: ["photos" as EntryName, byteName], count: 5 },
        target: p("/media/in"),
      },
      { kind: "text", text: "Copy 2 items" },
    ];
    for (const [index, label] of labels.entries()) {
      const job = { ...planJob(`l${index}`), label };
      unwrap(await repository.save(job));
      expect(unwrap(await repository.get(job.id)).label).toEqual(label);
    }
    const raw = db.connection.prepare("SELECT label, label_json FROM jobs WHERE id = 'l1'").get();
    expect(raw?.label).toBe("");
    expect(String(raw?.label_json)).toContain('"schemaVersion":3');
  });

  it("reads a label of format version 1 (before upload jobs) and stores an upload job with its label", async () => {
    unwrap(await repository.save(planJob("v1")));
    const v1 = JSON.stringify({ schemaVersion: 1, kind: "delete", items: { names: ["a.txt"], count: 1 } });
    db.connection.prepare("UPDATE jobs SET label_json = ? WHERE id = 'v1'").run(v1);
    expect(unwrap(await repository.get("v1" as JobId)).label).toEqual({
      kind: "delete",
      items: { names: ["a.txt"], count: 1 },
    });
    const run = {
      target: p("/media/in"),
      files: [{ path: ["photos" as EntryName, byteName], size: 3 }],
      folders: [],
      conflictPolicy: "ask" as const,
    };
    const upload = {
      ...unwrap(createUploadJob({ id: "up" as JobId, ownerId: alice, run, now: 1 })),
      status: "running" as const,
      startedAt: 2,
    };
    unwrap(await repository.save(upload));
    expect(unwrap(await repository.get(upload.id))).toEqual(upload);
  });

  it("reads a label of format version 2 (before download jobs) and stores a download job with its label", async () => {
    unwrap(await repository.save(planJob("v2")));
    const v2 = JSON.stringify({ schemaVersion: 2, kind: "delete", items: { names: ["a.txt"], count: 1 } });
    db.connection.prepare("UPDATE jobs SET label_json = ? WHERE id = 'v2'").run(v2);
    expect(unwrap(await repository.get("v2" as JobId)).label).toEqual({
      kind: "delete",
      items: { names: ["a.txt"], count: 1 },
    });
    const run = {
      pluginId: "archive-zip",
      operationId: "pack",
      sources: [p("/media/in/photos"), p("/media/in/b.txt")],
      fileName: "in.zip" as EntryName,
      mime: "application/zip",
    };
    const download = unwrap(createDownloadJob({ id: "dl" as JobId, ownerId: alice, run, now: 1 }));
    unwrap(await repository.save(download));
    expect(unwrap(await repository.get(download.id))).toEqual(download);
  });

  it("reads the text label of a version 4 database as a text label and stores structured ones from now on", async () => {
    const oldFile = join(temp.path, "v4.db");
    const old = SqliteDatabase.open(oldFile);
    old.connection.exec(
      "CREATE TABLE schema_meta (version INTEGER NOT NULL); INSERT INTO schema_meta VALUES (4)",
    );
    for (const sql of MIGRATIONS.slice(0, 4)) old.connection.exec(sql);
    old.connection
      .prepare(
        `INSERT INTO jobs (id, kind, status, owner_id, label, progress_json, attempt, created_at, step_ref_format)
         VALUES ('j1', 'plan', 'succeeded', 'alice', 'Copy "a.txt" to /work/dst', '{}', 1, 1, 1)`,
      )
      .run();
    const migrated = new SqliteJobRepository(old);
    const job = unwrap(await migrated.get("j1" as JobId));
    expect(job.label).toEqual({ kind: "text", text: 'Copy "a.txt" to /work/dst' });
    // Saved again, it keeps its text.
    unwrap(await migrated.save(job));
    expect(unwrap(await migrated.get("j1" as JobId)).label).toEqual(job.label);
    const label = { kind: "delete", items: { names: ["a.txt" as EntryName], count: 1 } } as const;
    unwrap(await migrated.save({ ...job, label }));
    expect(unwrap(await migrated.get("j1" as JobId)).label).toEqual(label);
    old.close();
  });

  it("reads a job whose stored label cannot be read with its text label", async () => {
    unwrap(await repository.save({ ...planJob("j1"), label: { kind: "text", text: "Old" } }));
    db.connection.prepare(`UPDATE jobs SET label_json = '{"schemaVersion":99}' WHERE id = 'j1'`).run();
    expect(unwrap(await repository.get("j1" as JobId)).label).toEqual({ kind: "text", text: "Old" });
  });

  it("reads a draft of format version 1 as a clipboard draft and keeps a plan template", async () => {
    const { plan: _plan, ...noPlan } = planJob("old", alice, 5);
    unwrap(
      await repository.save({
        ...noPlan,
        status: "draft",
        draft: { kind: "transfer", mode: "cut", sources: [p("/media/a.txt")] },
      }),
    );
    // As version 1 stored it: no kind.
    db.connection
      .prepare(
        `UPDATE jobs SET draft_json = '{"schemaVersion":1,"mode":"cut","sources":[{"rootId":"media","segments":["a.txt"]}]}' WHERE id = 'old'`,
      )
      .run();
    const old = unwrap(await repository.get("old" as JobId));
    expect(old.draft).toEqual({ kind: "transfer", mode: "cut", sources: [p("/media/a.txt")] });
    const template = {
      kind: "planTemplate" as const,
      title: "Unpack a.zip",
      pluginId: "archive-zip",
      pluginVersion: "1.1.0",
      operations: [
        {
          operationId: "unpack",
          input: { level: 1 },
          inputs: [p("/media/a.zip")],
          declaredOutputs: [["a" as EntryName], []],
        },
      ],
      conflictPolicy: "skip" as const,
    };
    unwrap(await repository.save({ ...noPlan, id: "template" as JobId, status: "draft", draft: template }));
    expect(unwrap(await repository.get("template" as JobId)).draft).toEqual(template);
  });

  it("migrates once and refuses a database newer than this build", () => {
    expect(db.connection.prepare("SELECT version FROM schema_meta").get()).toEqual({
      version: MIGRATIONS.length,
    });
    expect(() => new SqliteJobRepository(db)).not.toThrow();
    db.connection.prepare("UPDATE schema_meta SET version = 99").run();
    expect(() => new SqliteJobRepository(db)).toThrow(/newer than this fdash build/);
  });
});
