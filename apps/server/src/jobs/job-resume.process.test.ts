import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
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

  const eachFile = (type: "copy" | "move", count: number): Operation[] =>
    Array.from({ length: count }, (_, index) => ({
      type,
      from: p(`/media/in/${nameOf(index)}`),
      to: p(`/media/out/${nameOf(index)}`),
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

  async function start(): Promise<IsolationCore> {
    isolated = await createIsolationCore(dir.path, { extraRoots: ["other"] });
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
    expect(readdirSync(folder)).toHaveLength(count);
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

  it("retries moves after the worker was killed", async () => {
    seed(2000);
    const { core } = await start();
    const reached = untilHolds(out, 500);
    const job = createPlanJob({
      id: "job-crashed" as JobId,
      ownerId: OWNER_IDENTITY.id,
      plan: planOf(eachFile("move", 2000), "ask"),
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
    }
    expect(readdirSync(source)).toEqual([]);
    expectAllAt(out, 2000);
  }, 60_000);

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
