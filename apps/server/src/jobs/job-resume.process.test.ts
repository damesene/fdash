import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  watch,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { findWorkerOrphans, killProcessGroup, WORKER_JOB_ARG } from "@fdash-app/adapters-node";
import { testPath as p } from "@fdash-app/application/testing";
import { planToDto } from "@fdash-app/core-api/wire";
import {
  type ConflictPolicy,
  createPlan,
  createPlanJob,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createIsolationCore,
  type IsolationCore,
  untilStatus,
  WORKER_ENTRY,
} from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/**
 * Jobs cut off in the middle and continued (brief 7.4), with real processes, a real SQLite file and
 * real folders: a step the job did is found again by what it recorded before it, never done twice
 * and never guessed.
 */
const DISK_FIXTURE = new URL("../../../worker/src/test-support/disk-fixture.ts", import.meta.url).href;
const SERVER_FIXTURE = fileURLToPath(new URL("../test-support/isolation-plan-server.ts", import.meta.url));

describe("a job cut off in the middle", () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let source: string;
  let out: string;

  beforeEach(() => {
    dir = createTempDir("job-resume");
    source = join(dir.path, "media", "in");
    out = join(dir.path, "media", "out");
    for (const folder of [source, out, join(dir.path, "other")]) mkdirSync(folder, { recursive: true });
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  const nameOf = (index: number) => `f${String(index).padStart(4, "0")}.txt`;

  function seed(count: number): void {
    for (let index = 0; index < count; index += 1)
      writeFileSync(join(source, nameOf(index)), `content of ${index}`);
  }

  function planOf(operations: readonly Operation[], conflictPolicy: ConflictPolicy) {
    return createPlan({
      id: "plan-resumed" as PlanId,
      title: "Resumed",
      origin: { kind: "core" },
      operations: [...operations],
      conflictPolicy,
    });
  }

  const eachFile = (type: "copy" | "move", count: number, to = "/media/out"): Operation[] =>
    Array.from({ length: count }, (_, index) => ({
      type,
      from: p(`/media/in/${nameOf(index)}`),
      to: p(`${to}/${nameOf(index)}`),
    }));

  /** Resolves when `folder` holds at least `count` finished items. */
  function untilHolds(folder: string, count: number): Promise<void> {
    const full = () => readdirSync(folder).filter((name) => !name.startsWith(".fdash-")).length >= count;
    return new Promise((resolve) => {
      const watcher = watch(folder, () => {
        if (!full()) return;
        watcher.close();
        resolve();
      });
      if (full()) {
        watcher.close();
        resolve();
      }
    });
  }

  /** Runs the plan in a server of its own and kills that server once `out` holds `count` items. */
  async function killServerAt(
    operations: readonly Operation[],
    conflictPolicy: ConflictPolicy,
    count: number,
  ): Promise<JobId> {
    writeFileSync(join(dir.path, "plan.json"), JSON.stringify(planToDto(planOf(operations, conflictPolicy))));
    const reached = untilHolds(out, count);
    const server = spawn(process.execPath, ["--conditions=@fdash-app/source", SERVER_FIXTURE, dir.path], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise((resolve) => server.once("exit", resolve));
    const line = new Promise<string>((resolve, reject) => {
      createInterface({ input: server.stdout }).once("line", resolve);
      server.once("exit", (code) => reject(new Error(`The server fixture exited with ${String(code)}`)));
    });
    line.catch(() => undefined);
    await reached;
    server.kill("SIGKILL");
    await exited;
    const { jobId } = JSON.parse(await line) as { jobId: JobId };
    await untilNoWorker(jobId);
    return jobId;
  }

  async function untilNoWorker(id: JobId): Promise<void> {
    const until = Date.now() + 10_000;
    while ((await findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, new Set([id]))).length > 0) {
      if (Date.now() > until) throw new Error(`The worker of ${id} is still alive`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function start(
    synchronousFileCalls = true,
    workerArgs: readonly string[] = [],
  ): Promise<IsolationCore> {
    const options = { extraRoots: ["other"], synchronousFileCalls, workerArgs };
    isolated = await createIsolationCore(dir.path, options);
    return isolated;
  }

  /** Resumes the job and waits for its end; a question fails the test (nothing asks here). */
  async function resume(id: JobId) {
    const { core } = await start();
    await untilStatus(core, id, ["interrupted"]);
    unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, id));
    return untilStatus(core, id, ["succeeded", "failed", "waitingInput"], 30_000);
  }

  const expectAllAt = (folder: string, count: number) => {
    const expected = new Set(Array.from({ length: count }, (_, index) => nameOf(index)));
    const names = readdirSync(folder);
    // Named, so a failure says what is there too many: a temporary file or a numbered copy.
    expect(names.filter((name) => !expected.has(name))).toEqual([]);
    expect(names).toHaveLength(count);
    for (const index of [0, Math.floor(count / 2), count - 1])
      expect(readFileSync(join(folder, nameOf(index)), "utf8")).toBe(`content of ${index}`);
  };

  it("resumes 2000 moves after the server was killed at about 500", async () => {
    seed(2000);
    const id = await killServerAt(eachFile("move", 2000), "ask", 500);
    expect(readdirSync(out).length).toBeLessThan(2000);
    const ended = await resume(id);
    expect(ended.job.error).toBeUndefined();
    expect(ended.job.status).toBe("succeeded");
    expect(readdirSync(source)).toEqual([]);
    expectAllAt(out, 2000);
  }, 60_000);

  it("fails a resumed move whose file was lost for another reason, and does not report it as moved", async () => {
    seed(1000);
    const id = await killServerAt(eachFile("move", 1000), "ask", 200);
    const lost = join(source, nameOf(999));
    expect(existsSync(lost)).toBe(true);
    unlinkSync(lost);
    writeFileSync(join(out, nameOf(999)), "someone else's file");
    const ended = await resume(id);
    expect(ended.job.status).toBe("failed");
    expect(ended.job.error?.code).toBe("NOT_FOUND");
  }, 60_000);

  it.each([
    { synchronous: true, devices: "one device" },
    { synchronous: false, devices: "one device" },
    { synchronous: true, devices: "two devices" },
    { synchronous: false, devices: "two devices" },
  ])(
    "retries moves on $devices after the worker was killed (synchronous: $synchronous)",
    async (mode) => {
      const apart = mode.devices === "two devices";
      const target = apart ? join(dir.path, "other") : out;
      seed(2000);
      const query = new URLSearchParams({ apart: realpathSync.native(target) });
      const { core } = await start(mode.synchronous, apart ? ["--import", `${DISK_FIXTURE}?${query}`] : []);
      // In the middle of a group: across devices its files are copied, and their sources still there.
      const reached = untilHolds(target, 500);
      const job = createPlanJob({
        id: "job-crashed" as JobId,
        ownerId: OWNER_IDENTITY.id,
        plan: planOf(eachFile("move", 2000, apart ? "/other" : "/media/out"), "ask"),
        now: Date.now(),
      });
      unwrap(await core.coordinator.submit(job));
      await untilStatus(core, job.id, ["running"]);
      const pid = (await findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, new Set([job.id])))[0];
      await reached;
      if (pid !== undefined) killProcessGroup(pid);
      const crashed = await untilStatus(core, job.id, ["failed", "succeeded"]);
      // On a machine so fast that the job ended first there is nothing to retry.
      if (crashed.job.status === "failed") {
        const retried = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, job.id));
        const ended = await untilStatus(core, retried.job.id, ["succeeded", "failed"], 30_000);
        expect(ended.job.error).toBeUndefined();
        expect(ended.job.result?.itemsSkipped).toBeUndefined();
      }
      expect(readdirSync(source)).toEqual([]);
      expectAllAt(target, 2000);
    },
    60_000,
  );

  it.each(["skip", "overwrite"] as const)(
    "keeps every moved file when the user replaced copies before a retry with %s",
    async (policy) => {
      seed(2000);
      const other = join(dir.path, "other");
      const query = new URLSearchParams({ apart: realpathSync.native(other) });
      const { core } = await start(true, ["--import", `${DISK_FIXTURE}?${query}`]);
      const reached = untilHolds(other, 500);
      const plan = planOf(eachFile("move", 2000, "/other"), policy);
      const job = createPlanJob({
        id: "job-crashed" as JobId,
        ownerId: OWNER_IDENTITY.id,
        plan,
        now: Date.now(),
      });
      unwrap(await core.coordinator.submit(job));
      await untilStatus(core, job.id, ["running"]);
      const pid = (await findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, new Set([job.id])))[0];
      await reached;
      if (pid !== undefined) killProcessGroup(pid);
      const crashed = await untilStatus(core, job.id, ["failed", "succeeded"]);
      if (crashed.job.status !== "failed") return;
      // The files of the group that was cut off: copied, and still at their sources.
      const both = readdirSync(source).filter((name) => existsSync(join(other, name)));
      for (const name of both) {
        const { size, mtimeMs } = statSync(join(source, name));
        writeFileSync(join(other, name), "U".repeat(size));
        utimesSync(join(other, name), mtimeMs / 1000, mtimeMs / 1000);
      }
      const retried = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, job.id));
      const ended = await untilStatus(core, retried.job.id, ["succeeded", "failed"], 30_000);
      expect(ended.job.error).toBeUndefined();
      expect(ended.job.result?.itemsSkipped ?? 0).toBe(policy === "skip" ? both.length : 0);
      expect(readdirSync(source)).toEqual(policy === "skip" ? both : []);
      for (let index = 0; index < 2000; index += 1) {
        const kept = join(policy === "skip" && both.includes(nameOf(index)) ? source : other, nameOf(index));
        expect(readFileSync(kept, "utf8")).toBe(`content of ${index}`);
      }
    },
    60_000,
  );

  it.each(["resume", "retry"] as const)(
    "keeps the originals in a %s when one was not copied, although the plan deletes them",
    async (how) => {
      seed(2000);
      const operations = [...eachFile("copy", 2000), { type: "delete", path: p("/media/in") } as const];
      let id = "job-crashed" as JobId;
      if (how === "resume") id = await killServerAt(operations, "skip", 500);
      const { core } = await start();
      if (how === "retry") {
        const reached = untilHolds(out, 500);
        const plan = planOf(operations, "skip");
        const job = createPlanJob({ id, ownerId: OWNER_IDENTITY.id, plan, now: Date.now() });
        unwrap(await core.coordinator.submit(job));
        await untilStatus(core, id, ["running"]);
        const pid = (await findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, new Set([id])))[0];
        await reached;
        if (pid !== undefined) killProcessGroup(pid);
      }
      const stopped = await untilStatus(core, id, ["interrupted", "failed", "succeeded"]);
      const last = join(out, nameOf(1999));
      // On a machine so fast that the job got this far there is nothing to show.
      if (stopped.job.status === "succeeded" || existsSync(last)) return;
      writeFileSync(last, "the user's");
      if (how === "resume") unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, id));
      else id = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, id)).job.id;
      const ended = await untilStatus(core, id, ["succeeded", "failed"], 30_000);
      expect(ended.job.error).toBeUndefined();
      // The file and the delete of its folder.
      expect(ended.job.result?.itemsSkipped).toBe(2);
      expectAllAt(source, 2000);
      expect(readFileSync(last, "utf8")).toBe("the user's");
      expect(readFileSync(join(out, nameOf(1998)), "utf8")).toBe("content of 1998");
    },
    60_000,
  );

  it("resumes moves stopped by a controlled restart", async () => {
    seed(2000);
    const { core } = await start();
    const reached = untilHolds(out, 500);
    const job = createPlanJob({
      id: "job-restarted" as JobId,
      ownerId: OWNER_IDENTITY.id,
      plan: planOf(eachFile("move", 2000), "ask"),
      now: Date.now(),
    });
    unwrap(await core.coordinator.submit(job));
    await reached;
    await core.coordinator.interruptRunning();
    expect((await untilStatus(core, job.id, ["interrupted", "succeeded"])).job.status).toBe("interrupted");
    unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, job.id));
    const ended = await untilStatus(core, job.id, ["succeeded", "failed"], 30_000);
    expect(ended.job.error).toBeUndefined();
    expectAllAt(out, 2000);
  }, 60_000);

  it("leaves no second copy when a copy with policy 'rename' is resumed", async () => {
    seed(600);
    for (let index = 0; index < 600; index += 2) writeFileSync(join(out, nameOf(index)), "old");
    const folder: Operation = { type: "copy", from: p("/media/in"), to: p("/media/out") };
    const id = await killServerAt([folder], "rename", 450);
    const ended = await resume(id);
    expect(ended.job.status).toBe("succeeded");
    const names = readdirSync(out);
    expect(names.filter((name) => name.includes("(3)"))).toEqual([]);
    // Free names are taken as they are, the 300 existing files get one numbered copy each.
    expect(names.filter((name) => name.includes("(2)"))).toHaveLength(300);
    expect(names).toHaveLength(900);
  }, 60_000);

  it("does not ask about files the job copied itself when it is resumed", async () => {
    seed(600);
    const id = await killServerAt(eachFile("copy", 600), "ask", 150);
    const ended = await resume(id);
    expect(ended.question).toBeUndefined();
    expect(ended.job.status).toBe("succeeded");
    expectAllAt(out, 600);
    rmSync(source, { recursive: true });
  }, 60_000);
});
