import { spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  watch,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { findWorkerOrphans, WORKER_JOB_ARG } from "@fdash-app/adapters-node";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import {
  createPlan,
  createPlanJob,
  type JobId,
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
import { createTempDir, type TempDir, testTmpBase } from "../test-support/temp-dir.ts";

/**
 * The M3 isolation suite (brief 15.2, 16): jobs in real worker processes, started by the forked
 * worker pool from the real worker entry, on a real temporary directory and SQLite file. A worker
 * that crashes, hangs or is cancelled must not affect the server or other jobs, and a job running
 * when the server dies is resumable after its restart.
 */
const SERVER_FIXTURE = fileURLToPath(new URL("../test-support/isolation-server.ts", import.meta.url));

/** The worker process of a job, found by its command line (never by PID alone). */
async function workerOf(id: JobId): Promise<number | undefined> {
  return (await findWorkerOrphans(WORKER_ENTRY, WORKER_JOB_ARG, new Set([id])))[0];
}

async function untilNoWorker(id: JobId, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while ((await workerOf(id)) !== undefined) {
    if (Date.now() > until) throw new Error(`The worker of ${id} is still alive`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// POSIX only by design: the suite finds a job's worker through /proc (`findWorkerOrphans`, Linux
// only) and freezes workers with SIGSTOP, which Windows lacks. Worker processes on Windows are
// covered by fork-worker-pool.process.test.ts (docs/progress/windows-support.md, T4).
describe.skipIf(process.platform === "win32")("jobs in real worker processes", () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;

  beforeEach(() => {
    dir = createTempDir("job-isolation");
    mkdirSync(join(dir.path, "media", "docs"), { recursive: true });
    mkdirSync(join(dir.path, "media", "out"));
    writeFileSync(join(dir.path, "media", "docs", "a.txt"), "hello");
    writeFileSync(join(dir.path, "media", "docs", "b.txt"), "bbb");
  });

  afterEach(async (context) => {
    if (context.task.result?.state === "fail" && isolated !== undefined) {
      // What the core and the pool logged, kept for diagnosis next to the other test files.
      writeFileSync(
        join(testTmpBase(), "job-isolation-failure.log"),
        JSON.stringify(isolated.logger.records, null, 1),
      );
    }
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function start(options: { readonly heartbeatTimeoutMs?: number } = {}): Promise<Core> {
    isolated = await createIsolationCore(dir.path, options);
    return isolated.core;
  }

  async function copy(core: Core, source: string): Promise<JobId> {
    const stored = unwrap(
      await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
        kind: "copy",
        sources: [p(source)],
        targetDir: p("/media/out"),
        conflictPolicy: "ask",
      }),
    );
    return unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id)).job.id;
  }

  /** A job whose worker waits for an answer: alive, idle and deterministic. */
  async function waitingJob(core: Core): Promise<{ readonly id: JobId; readonly pid: number }> {
    writeFileSync(join(dir.path, "media", "out", "a.txt"), "old");
    const id = await copy(core, "/media/docs/a.txt");
    await untilStatus(core, id, ["waitingInput"]);
    const pid = await workerOf(id);
    if (pid === undefined) throw new Error("No worker process found for a waiting job");
    return { id, pid };
  }

  /** Another job runs to the end: the server and the pool still work. */
  async function stillWorks(core: Core): Promise<void> {
    const id = await copy(core, "/media/docs/b.txt");
    expect((await untilStatus(core, id, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "b.txt"), "utf8")).toBe("bbb");
  }

  it("copies a file in a worker process and records the job as succeeded", async () => {
    const core = await start();
    const id = await copy(core, "/media/docs/a.txt");
    expect((await untilStatus(core, id, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "a.txt"), "utf8")).toBe("hello");
    await untilNoWorker(id);
  }, 30_000);

  it("writes writeFile content that reaches the worker on a binary stream, not in a message (P-13)", async () => {
    const core = await start();
    const content = new TextEncoder().encode("<movie><title>Alien</title></movie>\n");
    const plan = createPlan({
      id: "plan-nfo" as PlanId,
      title: "Write an .nfo file",
      origin: { kind: "core" },
      operations: [
        { type: "mkdir", path: p("/media/out/Alien (1979)") },
        { type: "writeFile", path: p("/media/out/Alien (1979)/movie.nfo"), content },
      ],
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-nfo" as JobId, ownerId: OWNER_IDENTITY.id, plan, now: Date.now() });
    unwrap(await core.coordinator.submit(job));
    expect((await untilStatus(core, job.id, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "Alien (1979)", "movie.nfo"))).toEqual(
      Buffer.from(content),
    );
    await untilNoWorker(job.id);
  }, 30_000);

  it("asks about an existing file and follows the answer", async () => {
    const core = await start();
    const { id } = await waitingJob(core);
    const view = await untilStatus(core, id, ["waitingInput"]);
    expect(view.question).toMatchObject({ kind: "conflict", target: p("/media/out/a.txt") });
    const questionId = view.question?.questionId ?? "";
    unwrap(
      await core.useCases.answerJob.execute(OWNER_IDENTITY, id, {
        questionId,
        resolution: "overwrite",
        applyToAll: false,
      }),
    );
    expect((await untilStatus(core, id, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "a.txt"), "utf8")).toBe("hello");
  }, 30_000);

  it("fails only the job whose worker crashes", async () => {
    const core = await start();
    const { id, pid } = await waitingJob(core);
    process.kill(pid, "SIGKILL");
    const failed = await untilStatus(core, id, ["failed"]);
    expect(failed.job.error?.code).toBe("WORKER_CRASHED");
    await stillWorks(core);
  }, 30_000);

  it("kills a worker that stops sending heartbeats", async () => {
    // The watchdog runs from the spawn on, so the limit also covers the worker's start-up, which
    // took longer than 1.5 s on a loaded machine; 5 s still is 25 heartbeat intervals of 200 ms.
    const core = await start({ heartbeatTimeoutMs: 5_000 });
    const { id, pid } = await waitingJob(core);
    process.kill(pid, "SIGSTOP");
    const failed = await untilStatus(core, id, ["failed"]);
    expect(failed.job.error?.code).toBe("WORKER_UNRESPONSIVE");
    await untilNoWorker(id);
    await stillWorks(core);
  }, 30_000);

  it("cancels a job, also when its worker does not react, and keeps the target untouched", async () => {
    const core = await start();
    const polite = await waitingJob(core);
    unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, polite.id));
    expect((await untilStatus(core, polite.id, ["cancelled", "failed"])).job.status).toBe("cancelled");
    await untilNoWorker(polite.id);

    const stuck = await waitingJob(core);
    process.kill(stuck.pid, "SIGSTOP");
    unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, stuck.id));
    expect((await untilStatus(core, stuck.id, ["cancelled", "failed"])).job.status).toBe("cancelled");
    await untilNoWorker(stuck.id);
    expect(readFileSync(join(dir.path, "media", "out", "a.txt"), "utf8")).toBe("old");
    expect(readdirSync(join(dir.path, "media", "out")).sort()).toEqual(["a.txt"]);
    await stillWorks(core);
  }, 40_000);

  it("removes the partial file of a worker killed in the middle of a write and leaves the target alone", async () => {
    const core = await start();
    // A large sparse source: reading it costs nothing, writing it takes long enough to be cut off.
    const big = join(dir.path, "media", "docs", "big.bin");
    const handle = openSync(big, "w");
    ftruncateSync(handle, 512 * 1024 * 1024);
    closeSync(handle);
    writeFileSync(join(dir.path, "media", "out", "big.bin"), "old");
    const id = await copy(core, "/media/docs/big.bin");
    const asked = await untilStatus(core, id, ["waitingInput"]);
    const pid = await workerOf(id);
    if (pid === undefined) throw new Error("No worker process found for a waiting job");
    const out = join(dir.path, "media", "out");
    const partialSeen = new Promise<string>((resolve) => {
      const watcher = watch(out, (_event, name) => {
        if (name?.startsWith(".fdash-partial-") === true) {
          // Killed as soon as the partial file exists: the worker is in the middle of writing it.
          process.kill(-pid, "SIGKILL");
          watcher.close();
          resolve(name);
        }
      });
    });
    unwrap(
      await core.useCases.answerJob.execute(OWNER_IDENTITY, id, {
        questionId: asked.question?.questionId ?? "",
        resolution: "overwrite",
        applyToAll: false,
      }),
    );
    expect(await partialSeen).toMatch(new RegExp(`^\\.fdash-partial-${id}-`));
    const failed = await untilStatus(core, id, ["failed", "succeeded"]);
    expect(failed.job.status).toBe("failed");
    expect(failed.job.error?.code).toBe("WORKER_CRASHED");
    expect(readdirSync(out).sort()).toEqual(["big.bin"]);
    expect(readFileSync(join(out, "big.bin"), "utf8")).toBe("old");
    await untilNoWorker(id);
    await stillWorks(core);
  }, 40_000);

  it("makes a job interrupted when the server dies, and resumes it after the restart", async () => {
    writeFileSync(join(dir.path, "media", "out", "a.txt"), "old");
    const server = spawn(process.execPath, ["--conditions=@fdash-app/source", SERVER_FIXTURE, dir.path], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise((resolve) => server.once("exit", resolve));
    const line = await new Promise<string>((resolve, reject) => {
      createInterface({ input: server.stdout }).once("line", resolve);
      server.once("exit", (code) => reject(new Error(`The server fixture exited with ${String(code)}`)));
    });
    const { jobId } = JSON.parse(line) as { jobId: JobId };
    expect(await workerOf(jobId)).toBeDefined();
    server.kill("SIGKILL");
    await exited;
    // A worker never outlives its server: it exits when its link disconnects.
    await untilNoWorker(jobId);
    // What a worker killed in the middle of a write would leave; the restart removes it.
    const leftover = join(dir.path, "media", "out", `.fdash-partial-${jobId}-5`);
    writeFileSync(leftover, "half");

    const core = await start();
    const interrupted = await untilStatus(core, jobId, ["interrupted"]);
    // Removed by the cleanup worker, while the core is already up (P-8).
    const until = Date.now() + 10_000;
    while (existsSync(leftover)) {
      if (Date.now() > until) throw new Error("The partial file of the interrupted job is still there");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(interrupted.job.notResumable).toBeUndefined();
    unwrap(await core.useCases.resumeJob.execute(OWNER_IDENTITY, jobId));
    const asked = await untilStatus(core, jobId, ["waitingInput"]);
    const questionId = asked.question?.questionId ?? "";
    unwrap(
      await core.useCases.answerJob.execute(OWNER_IDENTITY, jobId, {
        questionId,
        resolution: "overwrite",
        applyToAll: false,
      }),
    );
    expect((await untilStatus(core, jobId, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "a.txt"), "utf8")).toBe("hello");
    expect(existsSync(join(dir.path, "fdash.db"))).toBe(true);
  }, 40_000);
});
