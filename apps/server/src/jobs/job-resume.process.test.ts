import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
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
/**
 * Few files, but more than one group of 64 steps: the worker is held at the step for file `HELD`, so
 * the first group has ended, the second is cut off in the middle and the rest has not begun.
 */
const FILES = 140;
const HELD = 96;
const LAST = FILES - 1;
const SERVER_FIXTURE = fileURLToPath(new URL("../test-support/isolation-plan-server.ts", import.meta.url));

/** Of its own for every job: a start ends the workers of its jobs, also those of a second run of this file. */
const newJobId = () => `job-${randomUUID()}` as JobId;

describe("a job cut off in the middle", () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let server: ChildProcess | undefined;
  let source: string;
  let out: string;

  beforeEach(() => {
    dir = createTempDir("job-resume");
    source = join(dir.path, "media", "in");
    out = join(dir.path, "media", "out");
    for (const folder of [source, out, join(dir.path, "other")]) mkdirSync(folder, { recursive: true });
  });

  afterEach(async () => {
    // Still there only when the test failed before it killed them.
    if (server?.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
    server = undefined;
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

  /** Node options that hold the worker at the rename of `name` (`disk-fixture`). */
  function holdingAt(options: Readonly<Record<string, string>> = { stopAt: nameOf(HELD) }): string[] {
    const query = new URLSearchParams({ ...options, stopped: join(dir.path, "held") });
    return ["--import", `${DISK_FIXTURE}?${query}`];
  }

  /** Resolves with the pid of the worker once it is held. */
  async function untilHeld(): Promise<number> {
    const until = Date.now() + 30_000;
    for (;;) {
      const pid = Number(existsSync(join(dir.path, "held")) && readFileSync(join(dir.path, "held"), "utf8"));
      if (pid > 0) return pid;
      if (Date.now() > until) throw new Error("No worker reached the step it should be held at");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Runs the plan in a server of its own and kills that server and its held worker. */
  async function killServer(
    operations: readonly Operation[],
    conflictPolicy: ConflictPolicy,
    workerArgs = holdingAt(),
  ): Promise<JobId> {
    writeFileSync(join(dir.path, "plan.json"), JSON.stringify(planToDto(planOf(operations, conflictPolicy))));
    const started = spawn(
      process.execPath,
      ["--conditions=@fdash-app/source", SERVER_FIXTURE, dir.path, ...workerArgs],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    server = started;
    const exited = new Promise((resolve) => started.once("exit", resolve));
    const line = new Promise<string>((resolve, reject) => {
      createInterface({ input: started.stdout }).once("line", resolve);
      started.once("exit", (code) => reject(new Error(`The server fixture exited with ${String(code)}`)));
    });
    line.catch(() => undefined);
    const pid = await untilHeld();
    const { jobId } = JSON.parse(await line) as { jobId: JobId };
    started.kill("SIGKILL");
    await exited;
    // Held, it cannot see that its server is gone (`job-isolation` proves that a worker does).
    killProcessGroup(pid);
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

  /** Submits the plan and kills its worker where it is held; the job is `failed` then. */
  async function failJob(
    core: IsolationCore["core"],
    operations: readonly Operation[],
    policy: ConflictPolicy,
  ) {
    const id = newJobId();
    const plan = planOf(operations, policy);
    const job = createPlanJob({ id, ownerId: OWNER_IDENTITY.id, plan, now: Date.now() });
    unwrap(await core.coordinator.submit(job));
    killProcessGroup(await untilHeld());
    expect((await untilStatus(core, id, ["failed", "succeeded"])).job.status).toBe("failed");
    return id;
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

  it("resumes moves after the server was killed in the middle of a group", async () => {
    seed(FILES);
    const id = await killServer(eachFile("move", FILES), "ask");
    expect(readdirSync(out)).toHaveLength(HELD);
    const ended = await resume(id);
    expect(ended.job.error).toBeUndefined();
    expect(ended.job.status).toBe("succeeded");
    expect(readdirSync(source)).toEqual([]);
    expectAllAt(out, FILES);
  }, 60_000);

  it.each([
    { step: "begun", index: HELD + 1 },
    { step: "not begun", index: LAST },
  ])(
    "fails a resumed move whose file was lost for another reason, and does not report it as moved (step $step)",
    async ({ index }) => {
      seed(FILES);
      const id = await killServer(eachFile("move", FILES), "ask");
      const lost = join(source, nameOf(index));
      expect(existsSync(lost)).toBe(true);
      unlinkSync(lost);
      writeFileSync(join(out, nameOf(index)), "someone else's file");
      const ended = await resume(id);
      expect(ended.job.status).toBe("failed");
      expect(ended.job.error?.code).toBe("NOT_FOUND");
    },
    60_000,
  );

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
      seed(FILES);
      const { core } = await start(
        mode.synchronous,
        holdingAt({ stopAt: nameOf(HELD), ...(apart ? { apart: realpathSync.native(target) } : {}) }),
      );
      const failed = await failJob(core, eachFile("move", FILES, apart ? "/other" : "/media/out"), "ask");
      expectAllAt(target, HELD);
      // Across devices the files of a group are copied first, and their sources are still there.
      expect(readdirSync(source)).toHaveLength(apart ? FILES - 64 : FILES - HELD);
      const retried = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, failed));
      const ended = await untilStatus(core, retried.job.id, ["succeeded", "failed"], 30_000);
      expect(ended.job.error).toBeUndefined();
      expect(ended.job.result?.itemsSkipped).toBeUndefined();
      expect(readdirSync(source)).toEqual([]);
      expectAllAt(target, FILES);
    },
    60_000,
  );

  it.each(["skip", "overwrite"] as const)(
    "keeps every moved file when the user replaced copies before a retry with %s",
    async (policy) => {
      seed(FILES);
      const other = join(dir.path, "other");
      const holding = holdingAt({ stopAt: nameOf(HELD), apart: realpathSync.native(other) });
      const { core } = await start(true, holding);
      const failed = await failJob(core, eachFile("move", FILES, "/other"), policy);
      // The files of the group that was cut off: copied, and still at their sources.
      const both = readdirSync(source).filter((name) => existsSync(join(other, name)));
      expect(both).toHaveLength(HELD - 64);
      for (const name of both) {
        const { size, mtimeMs } = statSync(join(source, name));
        writeFileSync(join(other, name), "U".repeat(size));
        utimesSync(join(other, name), mtimeMs / 1000, mtimeMs / 1000);
      }
      const retried = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, failed));
      const ended = await untilStatus(core, retried.job.id, ["succeeded", "failed"], 30_000);
      expect(ended.job.error).toBeUndefined();
      expect(ended.job.result?.itemsSkipped ?? 0).toBe(policy === "skip" ? both.length : 0);
      expect(readdirSync(source)).toEqual(policy === "skip" ? both : []);
      for (let index = 0; index < FILES; index += 1) {
        const kept = join(policy === "skip" && both.includes(nameOf(index)) ? source : other, nameOf(index));
        expect(readFileSync(kept, "utf8")).toBe(`content of ${index}`);
      }
    },
    60_000,
  );

  it.each(["resume", "retry"] as const)(
    "keeps the originals in a %s when one was not copied, although the plan deletes them",
    async (how) => {
      seed(FILES);
      const operations = [...eachFile("copy", FILES), { type: "delete", path: p("/media/in") } as const];
      let id = how === "resume" ? await killServer(operations, "skip") : undefined;
      const { core } = await start(true, how === "retry" ? holdingAt() : []);
      id ??= await failJob(core, operations, "skip");
      const last = join(out, nameOf(LAST));
      expect(existsSync(last)).toBe(false);
      writeFileSync(last, "the user's");
      if (how === "resume") unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, id));
      else id = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, id)).job.id;
      const ended = await untilStatus(core, id, ["succeeded", "failed"], 30_000);
      expect(ended.job.error).toBeUndefined();
      // The file and the delete of its folder.
      expect(ended.job.result?.itemsSkipped).toBe(2);
      expectAllAt(source, FILES);
      expect(readFileSync(last, "utf8")).toBe("the user's");
      expect(readFileSync(join(out, nameOf(LAST - 1)), "utf8")).toBe(`content of ${LAST - 1}`);
    },
    60_000,
  );

  it("resumes moves stopped by a controlled restart", async () => {
    seed(FILES);
    const { core } = await start(true, holdingAt());
    const job = createPlanJob({
      id: newJobId(),
      ownerId: OWNER_IDENTITY.id,
      plan: planOf(eachFile("move", FILES), "ask"),
      now: Date.now(),
    });
    unwrap(await core.coordinator.submit(job));
    await untilHeld();
    const interrupted = core.coordinator.interruptRunning();
    // The request to stop is on its way when the worker goes on.
    await new Promise((resolve) => setImmediate(resolve));
    rmSync(join(dir.path, "held"));
    await interrupted;
    expect((await untilStatus(core, job.id, ["interrupted", "succeeded"])).job.status).toBe("interrupted");
    expect(readdirSync(out).length).toBeLessThan(FILES);
    writeFileSync(join(dir.path, "held"), "not again");
    unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, job.id));
    const ended = await untilStatus(core, job.id, ["succeeded", "failed"], 30_000);
    expect(ended.job.error).toBeUndefined();
    expectAllAt(out, FILES);
  }, 60_000);

  it("leaves no second copy when a copy with policy 'rename' is resumed", async () => {
    seed(FILES);
    for (let index = 0; index < FILES; index += 2) writeFileSync(join(out, nameOf(index)), "old");
    // Its copy has its name, and nobody has heard of it.
    const numbered = nameOf(HELD).replace(".txt", " (2).txt");
    const folder: Operation = { type: "copy", from: p("/media/in"), to: p("/media/out") };
    const id = await killServer([folder], "rename", holdingAt({ stopAfter: numbered }));
    const ended = await resume(id);
    expect(ended.job.status).toBe("succeeded");
    const names = readdirSync(out);
    expect(names.filter((name) => name.includes("(3)"))).toEqual([]);
    // Free names are taken as they are, the existing files get one numbered copy each.
    expect(names.filter((name) => name.includes("(2)"))).toHaveLength(FILES / 2);
    expect(names).toHaveLength(FILES * 1.5);
  }, 60_000);

  it("does not ask about files the job copied itself when it is resumed", async () => {
    seed(FILES);
    const id = await killServer(eachFile("copy", FILES), "ask");
    const ended = await resume(id);
    expect(ended.question).toBeUndefined();
    expect(ended.job.status).toBe("succeeded");
    expectAllAt(out, FILES);
    rmSync(source, { recursive: true });
  }, 60_000);
});
