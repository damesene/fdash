import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ExitListener,
  type IncomingBinaryStream,
  type ManagedProcess,
  NO_RECORDED_STEPS,
  type OutgoingBinaryStream,
  type ProcessLauncher,
  type ProcessSpec,
  type RecordedStepSource,
  type WorkerEvent,
} from "@fdash-app/application";
import {
  createTransportPair,
  FakeClock,
  InMemoryRootRegistry,
  type InMemoryTransport,
  InMemoryVfs,
  testPath as p,
  RecordingLogger,
  recordedStepsOf,
} from "@fdash-app/application/testing";
import { RECORDED_STEPS_PAGE_SIZE, WORKER_PROTOCOL_VERSION } from "@fdash-app/contracts";
import { toPathDto } from "@fdash-app/core-api/wire";
import {
  createPlan,
  createPlanJob,
  domainError,
  err,
  type Job,
  type JobId,
  type Operation,
  type PlanId,
  type StepRef,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, describe, expect, it } from "vitest";
import { ForkProcessLauncher } from "./fork-process-launcher.ts";
import {
  DEFAULT_CLEANUP_TIME_LIMIT_MS,
  ForkWorkerPool,
  heartbeatIntervalFor,
  WORKER_JOB_ARG,
} from "./fork-worker-pool.ts";
import {
  findWorkerOrphans,
  partialFilePlaces,
  removeExactPartialFiles,
  removePartialFiles,
} from "./orphan-cleanup.ts";
import { SYSTEM_POOL_TIMERS } from "./system-pool-timers.ts";
import type { PoolTimers } from "./worker-pool-options.ts";

const sharedFixtures = fileURLToPath(
  new URL("../../../../rust/crates/adapters/tests/fixtures/", import.meta.url),
);

class ManualTimers implements PoolTimers {
  readonly pending = new Map<number, { at: number; callback: () => void }>();
  #now = 0;
  #next = 0;
  setTimeout(callback: () => void, ms: number): unknown {
    this.#next += 1;
    this.pending.set(this.#next, { at: this.#now + ms, callback });
    return this.#next;
  }
  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  now(): number {
    return this.#now;
  }
  advance(ms: number): void {
    this.#now += ms;
    for (const [id, timer] of [...this.pending]) {
      if (timer.at <= this.#now) {
        this.pending.delete(id);
        timer.callback();
      }
    }
  }
}

/** A worker process played by the test over an in-memory link. */
class FakeProcess implements ManagedProcess {
  readonly pid = 4242;
  readonly signals: string[] = [];
  /** A process stuck in the kernel (a hung mount): signals do not end it. */
  stuck = false;
  readonly #link: InMemoryTransport;
  readonly worker: InMemoryTransport;
  #exit: ExitListener | undefined;

  constructor() {
    const [server, worker] = createTransportPair();
    this.#link = server;
    this.worker = worker;
  }
  send(message: unknown): boolean {
    return this.#link.send(message);
  }
  onMessage(listener: (message: unknown) => void): void {
    this.#link.onMessage(listener);
  }
  onConnect(listener: () => void): void {
    this.#link.onConnect(listener);
  }
  onDisconnect(listener: () => void): void {
    this.#link.onDisconnect(listener);
  }
  openStream(): OutgoingBinaryStream {
    return this.#link.openStream();
  }
  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#link.onStream(listener);
  }
  close(): void {
    this.#link.close();
  }
  onExit(listener: ExitListener): void {
    this.#exit = listener;
  }
  kill(signal: "SIGTERM" | "SIGKILL"): void {
    this.signals.push(signal);
    if (signal === "SIGKILL" && !this.stuck) this.exit(null, "SIGKILL");
  }
  exit(code: number | null, signal: string | null = null): void {
    const listener = this.#exit;
    this.#exit = undefined;
    listener?.(code, signal);
  }
}

const settle = async () => {
  for (let index = 0; index < 10; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function setup(
  overrides: { readonly logger?: RecordingLogger; readonly operations?: readonly Operation[] } = {},
) {
  const clock = new FakeClock(1);
  const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/a.txt", "a").seedDir("/out");
  const roots = new InMemoryRootRegistry([media]);
  const timers = new ManualTimers();
  const logger = overrides.logger ?? new RecordingLogger();
  const processes: FakeProcess[] = [];
  const specs: ProcessSpec[] = [];
  const killed: number[] = [];
  /** The worker of job-1 a previous run left; `stuck` does not end when it is killed. */
  const orphan = { runs: true, stuck: false };
  const launcher: ProcessLauncher = {
    spawn: (spec) => {
      specs.push(spec);
      const process = new FakeProcess();
      processes.push(process);
      spawned.set(spec, process);
      return process;
    },
  };
  const pool = new ForkWorkerPool({
    launcher,
    workerEntry: "/app/worker.js",
    describeRoot: (rootId) =>
      rootId === "media" || rootId === "usb"
        ? {
            id: rootId,
            capabilities: {
              writable: true,
              caseSensitive: true,
              supportsSymlinks: true,
              supportsPosixPermissions: true,
            },
            provider: { type: "local", osPath: `/data/${rootId}` },
          }
        : undefined,
    roots,
    logger,
    timers,
    heartbeatIntervalMs: 2_000,
    synchronousFileCalls: true,
    heartbeatTimeoutMs: 15_000,
    cancelGraceMs: 5_000,
    killGraceMs: 3_000,
    verifyCrossDeviceMoveWithChecksum: false,
    findOrphans: async (ids) => (ids.has("job-1") && orphan.runs ? [111] : []),
    killPid: (pid) => {
      killed.push(pid);
      orphan.runs = orphan.stuck;
    },
  });
  const plan = createPlan({
    id: "job-1" as PlanId,
    title: "Copy",
    origin: { kind: "core" },
    operations: overrides.operations ?? [
      { type: "copy", from: p("/media/a.txt"), to: p("/media/out/a.txt") },
    ],
    conflictPolicy: "ask",
  });
  const job = createPlanJob({ id: "job-1" as JobId, ownerId: "owner" as UserId, plan, now: 1 });
  const events: WorkerEvent[] = [];
  const started = (recordedSteps: RecordedStepSource = NO_RECORDED_STEPS) => {
    const handle = unwrap(pool.start({ job, recordedSteps }, (event) => events.push(event)));
    const process = processes.at(-1);
    if (process === undefined) throw new Error("no process");
    const received: unknown[] = [];
    process.worker.onMessage((message) => received.push(message));
    return { handle, process, received };
  };
  return { pool, timers, specs, events, started, media, job, killed, logger, orphan };
}

const partial = toPathDto(p("/media/out/.fdash-partial-job-1-1"));

/** Fake processes by the spec they were started with. */
const spawned = new WeakMap<ProcessSpec, FakeProcess>();

/** The fake process of the startup cleanup worker (always the first one started in these tests). */
function cleanupProcess(specs: readonly ProcessSpec[]): FakeProcess {
  const spec = specs[0];
  const process = spec === undefined ? undefined : spawned.get(spec);
  if (process === undefined) throw new Error("No cleanup worker was started");
  return process;
}

describe("ForkWorkerPool", () => {
  it("starts the worker with its job marker and sends the job after ready", async () => {
    const { specs, started } = setup();
    const { process, received } = started();
    expect(specs[0]).toMatchObject({ entry: "/app/worker.js", args: [`${WORKER_JOB_ARG}job-1`] });
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received[0]).toMatchObject({
      type: "start",
      heartbeatIntervalMs: 2_000,
      synchronousFileCalls: true,
      job: {
        kind: "plan",
        id: "job-1",
        roots: [{ id: "media", provider: { osPath: "/data/media" } }],
        recordedSteps: [],
      },
    });
  });

  it("sends writeFile content on a binary stream after start, never in a message (P-13)", async () => {
    const nfo = new TextEncoder().encode("<movie/>");
    const empty = new Uint8Array(0);
    const { started } = setup({
      operations: [
        { type: "writeFile", path: p("/media/out/movie.nfo"), content: nfo },
        { type: "mkdir", path: p("/media/out/extras") },
        { type: "writeFile", path: p("/media/out/empty.txt"), content: empty },
      ],
    });
    const { process, received } = started();
    const streams = new Map<number, Promise<string>>();
    process.worker.onStream((stream) => {
      streams.set(
        stream.id,
        (async () => {
          const chunks: Uint8Array[] = [];
          for await (const chunk of stream) chunks.push(chunk);
          return Buffer.concat(chunks).toString("utf8");
        })(),
      );
    });
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    const start = received[0] as {
      job: {
        plan: { operations: unknown[] };
        writeFileStreams: { operationIndex: number; stream: number }[];
      };
    };
    expect(JSON.stringify(received)).not.toContain(Buffer.from(nfo).toString("base64"));
    expect(start.job.plan.operations[0]).toEqual({
      type: "writeFile",
      path: toPathDto(p("/media/out/movie.nfo")),
      size: nfo.byteLength,
      sha256: createHash("sha256").update(nfo).digest("hex"),
    });
    expect(start.job.writeFileStreams.map((entry) => entry.operationIndex)).toEqual([0, 2]);
    const [first, second] = start.job.writeFileStreams;
    expect(await streams.get(first?.stream ?? -1)).toBe("<movie/>");
    expect(await streams.get(second?.stream ?? -1)).toBe("");
  });

  it("sends recorded steps of a resumed job page by page, as the worker asks", async () => {
    const { started, events } = setup();
    // Keyset order is the refs' order as text, not the order they were done in.
    const refs = Array.from(
      { length: RECORDED_STEPS_PAGE_SIZE + 5 },
      (_, index) => `0:f${index}` as StepRef,
    ).sort();
    const done = (page: readonly StepRef[]) => page.map((ref) => ({ ref, status: "done" }));
    let reads = 0;
    const source = recordedStepsOf(refs);
    const { process, received } = started({
      page: (request) => {
        reads += 1;
        return source.page(request);
      },
    });
    expect(reads).toBe(0);
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    const start = received[0] as { job: { recordedSteps: unknown[]; moreRecordedSteps?: boolean } };
    expect(start.job.recordedSteps).toEqual(done(refs.slice(0, RECORDED_STEPS_PAGE_SIZE)));
    expect(start.job.moreRecordedSteps).toBe(true);
    process.worker.send({ type: "nextRecordedSteps" });
    await settle();
    expect(received[1]).toEqual({
      type: "recordedSteps",
      steps: done(refs.slice(RECORDED_STEPS_PAGE_SIZE)),
      more: false,
    });
    expect(reads).toBe(2);
    process.worker.send({ type: "nextRecordedSteps" });
    await settle();
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "protocolError" });
  });

  it("fails the job when a page of recorded steps cannot be read, and kills the worker", async () => {
    const { started, events } = setup();
    const { process, received } = started({
      page: async () => err(domainError("IO_ERROR", "The job database could not be used")),
    });
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received).toEqual([]);
    expect(process.signals).toEqual(["SIGKILL"]);
    expect(events.at(-2)).toMatchObject({ type: "result", status: "failed", error: { code: "IO_ERROR" } });
    expect(events.at(-1)).toMatchObject({ type: "exited" });
  });

  it("passes validated events on and ends with exited after the result", async () => {
    const { started, events } = setup();
    const { process } = started();
    process.worker.send({ type: "progress", progress: { phase: "working", bytesDone: 1, itemsDone: 0 } });
    process.worker.send({ type: "stepStarted", ref: "0:", current: toPathDto(p("/media/a.txt")), partial });
    process.worker.send({
      type: "stepsDone",
      steps: [{ seq: 1, operationIndex: 0, ref: "0:", status: "done", bytes: 1 }],
    });
    process.worker.send({ type: "log", level: "warn", message: "careful" });
    process.worker.send({ type: "result", status: "succeeded", result: { itemsSkipped: 1 } });
    await settle();
    process.exit(0);
    await settle();
    expect(events.map((event) => event.type)).toEqual([
      "progress",
      "stepStarted",
      "stepsDone",
      "log",
      "result",
      "exited",
    ]);
    expect(events.at(-2)).toEqual({ type: "result", status: "succeeded", result: { itemsSkipped: 1 } });
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "completed", exitCode: 0 });
  });

  it("kills a worker that sends an invalid message or announces a file it may not write", async () => {
    const invalid = setup();
    const first = invalid.started();
    first.process.worker.send({ type: "progress", progress: "lots" });
    await settle();
    expect(first.process.signals).toEqual(["SIGKILL"]);
    expect(invalid.events.at(-1)).toMatchObject({ type: "exited", reason: "protocolError" });
    const foreign = setup();
    const second = foreign.started();
    second.process.worker.send({ type: "stepStarted", ref: "0:", partial: toPathDto(p("/media/a.txt")) });
    await settle();
    expect(foreign.events.at(-1)).toMatchObject({ type: "exited", reason: "protocolError" });
  });

  it("kills a worker without heartbeat and removes the partial file of its step", async () => {
    const { started, timers, events, media } = setup();
    const { process } = started();
    media.seedFile("/out/.fdash-partial-job-1-1", "half");
    process.worker.send({ type: "stepStarted", ref: "0:", partial });
    await settle();
    timers.advance(14_000);
    process.worker.send({ type: "heartbeat", ts: 1 });
    await settle();
    timers.advance(14_000);
    expect(process.signals).toEqual([]);
    timers.advance(1_000);
    await settle();
    expect(process.signals).toEqual(["SIGKILL"]);
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "unresponsive", signal: "SIGKILL" });
    expect((await media.stat(p("/media/out/.fdash-partial-job-1-1"))).ok).toBe(false);
  });

  it("removes the partial file a failed step could not remove itself", async () => {
    const { started, events, media } = setup();
    const { process } = started();
    media.seedFile("/out/.fdash-partial-job-1-1", "half");
    const error = { code: "PERMISSION_DENIED", message: "Held" };
    process.worker.send({ type: "stepStarted", ref: "0:", partial });
    process.worker.send({
      type: "stepsDone",
      steps: [{ seq: 1, operationIndex: 0, ref: "0:", status: "failed", bytes: 0, errorCode: error.code }],
    });
    process.worker.send({ type: "result", status: "failed", error });
    await settle();
    process.exit(0);
    await settle();
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "completed" });
    expect((await media.stat(p("/media/out/.fdash-partial-job-1-1"))).ok).toBe(false);
  });

  it.each(["completed", "crashed"] as const)(
    "reports a worker that ended before it was taken for silent as %s",
    async (reason) => {
      const { started, events, timers } = setup();
      const { process } = started();
      // The signal comes too late for it.
      process.stuck = true;
      timers.advance(15_001);
      expect(process.signals).toEqual(["SIGKILL"]);
      if (reason === "completed") process.worker.send({ type: "result", status: "succeeded" });
      await settle();
      process.exit(reason === "completed" ? 0 : 134);
      await settle();
      expect(events.at(-1)).toMatchObject({ type: "exited", reason });
    },
  );

  it("keeps a running step's partial file when a batch reports earlier steps, and removes it on kill", async () => {
    const { started, timers, events, media } = setup();
    const { process } = started();
    media.seedFile("/out/.fdash-partial-job-1-2", "half");
    process.worker.send({ type: "stepStarted", ref: "0:a", partial });
    process.worker.send({
      type: "stepStarted",
      ref: "0:b",
      partial: toPathDto(p("/media/out/.fdash-partial-job-1-2")),
    });
    // The flush timer sends step a's batch while step b still writes.
    process.worker.send({
      type: "stepsDone",
      steps: [{ seq: 1, operationIndex: 0, ref: "0:a", status: "done", bytes: 1 }],
    });
    await settle();
    timers.advance(15_000);
    await settle();
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "unresponsive" });
    expect((await media.stat(p("/media/out/.fdash-partial-job-1-2"))).ok).toBe(false);
  });

  it("removes every announced partial file whose step was not reported done", async () => {
    const { started, events, media } = setup();
    const { process } = started();
    media.seedFile("/out/.fdash-partial-job-1-1", "one").seedFile("/out/.fdash-partial-job-1-2", "two");
    process.worker.send({ type: "stepStarted", ref: "0:a", partial });
    process.worker.send({
      type: "stepStarted",
      ref: "0:b",
      partial: toPathDto(p("/media/out/.fdash-partial-job-1-2")),
    });
    await settle();
    process.exit(null, "SIGKILL");
    await settle();
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "crashed" });
    const names = unwrap(await media.list(p("/media/out"))).entries.map((entry) => entry.name);
    expect(names).toEqual([]);
  });

  it("fails the job as incompatible when the worker speaks another protocol version", async () => {
    const { started, events } = setup();
    const { process, received } = started();
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION + 1 });
    await settle();
    expect(received).toEqual([]);
    expect(process.signals).toEqual(["SIGKILL"]);
    // The same detail types as the worker reports when it notices the mismatch (R-B5).
    expect(events[0]).toMatchObject({
      type: "result",
      status: "failed",
      error: {
        code: "UNSUPPORTED",
        details: {
          reason: "incompatibleWorkerProtocol",
          workerVersion: String(WORKER_PROTOCOL_VERSION + 1),
          serverVersion: String(WORKER_PROTOCOL_VERSION),
        },
      },
    });
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "protocolError" });
  });

  it("treats a second ready as a protocol error", async () => {
    const { started, events } = setup();
    const { process, received } = started();
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    // The start follows the first page of completed steps, read asynchronously.
    await settle();
    expect(received.filter((message) => (message as { type: string }).type === "start")).toHaveLength(1);
    process.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received.filter((message) => (message as { type: string }).type === "start")).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "protocolError" });
  });

  it("never lets a worker's log fields replace the job id", async () => {
    const logger = new RecordingLogger();
    const { started } = setup({ logger });
    const { process } = started();
    process.worker.send({
      type: "log",
      level: "warn",
      message: "careful",
      fields: { jobId: "forged", n: 1 },
    });
    await settle();
    expect(logger.records.at(-1)).toMatchObject({ message: "careful", fields: { jobId: "job-1", n: 1 } });
  });

  it("passes steps about to begin on and tells the worker when they are stored", async () => {
    const { started, events } = setup();
    const { handle, process, received } = started();
    const intent = { source: { kind: "file", size: 1, mtimeMs: 5, identity: "local:1:2", born: "9" } };
    const step = {
      operationIndex: 0,
      ref: "0:",
      source: toPathDto(p("/media/a.txt")),
      target: toPathDto(p("/media/b.txt")),
      intent,
    };
    process.worker.send({ type: "stepsIntended", batch: 7, steps: [step] });
    await settle();
    expect(events.at(-1)).toMatchObject({ type: "stepsIntended", batch: 7, steps: [{ ref: "0:", intent }] });
    expect(received).toEqual([]);
    handle.intentsRecorded(7);
    await settle();
    expect(received).toEqual([{ type: "intentsRecorded", batch: 7 }]);
  });

  it("stops a worker for a restart: a message, then SIGKILL when it stays, and waits for the exit", async () => {
    const { started, timers } = setup();
    const { handle, process, received } = started();
    let stopped = false;
    const stopping = handle.stop().then(() => {
      stopped = true;
    });
    await settle();
    expect(received).toEqual([{ type: "cancel", reason: "restart" }]);
    expect(process.signals).toEqual([]);
    expect(stopped).toBe(false);
    timers.advance(2_000);
    expect(process.signals).toEqual(["SIGKILL"]);
    await stopping;
    expect(stopped).toBe(true);
  });

  it("gives up a worker that is still there after it was killed, so a restart goes on", async () => {
    const { started, timers } = setup();
    const { handle, process } = started();
    process.stuck = true;
    let ended: boolean | undefined;
    const stopping = handle.stop().then((answer) => {
      ended = answer;
    });
    timers.advance(2_000);
    expect(process.signals).toEqual(["SIGKILL"]);
    timers.advance(2_999);
    await settle();
    expect(ended).toBeUndefined();
    timers.advance(1);
    await stopping;
    expect(ended).toBe(false);
  });

  it("escalates a cancel: message, SIGTERM after the grace period, SIGKILL after another", async () => {
    const { started, timers, events } = setup();
    const { process, handle, received } = started();
    handle.cancel("user");
    await settle();
    expect(received).toEqual([{ type: "cancel", reason: "user" }]);
    timers.advance(5_000);
    expect(process.signals).toEqual(["SIGTERM"]);
    timers.advance(3_000);
    await settle();
    expect(process.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(events.at(-1)).toMatchObject({ type: "exited", reason: "killedAfterCancel" });
  });

  it("reports an exit without a result as a crash", async () => {
    const { started, events } = setup();
    const { process } = started();
    process.exit(134, null);
    await settle();
    expect(events).toEqual([{ type: "exited", reason: "crashed", exitCode: 134, signal: null }]);
  });

  it("refuses jobs that touch unknown roots", () => {
    const { pool, job } = setup();
    const plan = createPlan({
      id: "job-2" as PlanId,
      title: "Delete",
      origin: { kind: "core" },
      operations: [{ type: "delete", path: p("/other/x") }],
      conflictPolicy: "ask",
    });
    const other = createPlanJob({ id: "job-2" as JobId, ownerId: job.ownerId, plan, now: 1 });
    const result = pool.start({ job: other, recordedSteps: NO_RECORDED_STEPS }, () => undefined);
    expect(!result.ok && result.error.code).toBe("NOT_FOUND");
  });

  it("kills orphans at once and removes partial files in a cleanup worker, not in the server", async () => {
    const { pool, media, job, killed, specs, events } = setup();
    media.seedFile("/out/.fdash-partial-job-1-7", "x");
    await pool.cleanupOrphans([job]);
    expect(killed).toEqual([111]);
    // Nothing was removed by the pool itself: the cleanup worker does it.
    expect((await media.stat(p("/media/out/.fdash-partial-job-1-7"))).ok).toBe(true);
    expect(specs).toHaveLength(1);
    expect(specs[0]?.args?.[0]).toMatch(/^--fdash-job=cleanup-/);
    // A resumed job waits for the cleanup worker before its own worker starts.
    const handle = unwrap(
      pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)),
    );
    expect(specs).toHaveLength(1);
    // Meanwhile the job says it waits instead of showing a scan that does not move (R-B1).
    await settle();
    expect(events).toEqual([
      { type: "progress", progress: { phase: "scanning", waiting: true, bytesDone: 0, itemsDone: 0 } },
    ]);
    const cleaner = cleanupProcess(specs);
    const received: unknown[] = [];
    cleaner.worker.onMessage((message) => received.push(message));
    cleaner.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received[0]).toMatchObject({
      type: "start",
      job: {
        kind: "cleanup",
        roots: [{ id: "media" }],
        jobs: [
          {
            jobId: "job-1",
            places: [
              { dir: toPathDto(p("/media/out")), deep: false },
              { dir: toPathDto(p("/media/out/a.txt")), deep: true },
            ],
          },
        ],
      },
    });
    cleaner.worker.send({ type: "result", status: "succeeded" });
    cleaner.exit(0);
    await settle();
    expect(specs).toHaveLength(2);
    expect(specs[1]?.args).toEqual([`${WORKER_JOB_ARG}job-1`]);
    await handle.kill();
    await pool.cleanupDone();
  });

  it.each(["succeeded", "failed"] as const)(
    "removes files left by ended jobs in a cleanup worker only those jobs wait for: %s",
    async (status) => {
      const { pool, job, specs, events } = setup();
      const file = p("/media/out/.fdash-partial-job-1-7");
      const elsewhere = p("/unplugged/out/.fdash-partial-job-1-8");
      const removed = pool.removeLeftFiles([{ jobId: job.id, files: [file, elsewhere] }]);
      const cleaner = cleanupProcess(specs);
      const received: unknown[] = [];
      cleaner.worker.onMessage((message) => received.push(message));
      cleaner.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
      await settle();
      const jobs = [{ jobId: "job-1", places: [], files: [toPathDto(file)] }];
      expect(received[0]).toMatchObject({ job: { kind: "cleanup", roots: [{ id: "media" }], jobs } });
      const start = (started: Job) =>
        unwrap(pool.start({ job: started, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)));
      const other = start({ ...job, id: "job-2" as JobId });
      expect(specs).toHaveLength(2);
      // The job itself runs again under its id, so it would write files of the names being removed.
      const same = start(job);
      expect(specs).toHaveLength(2);
      cleaner.worker.send({ type: "result", status });
      await settle();
      cleaner.exit(0);
      expect(await removed).toBe(status === "succeeded");
      await settle();
      expect(specs).toHaveLength(3);
      await Promise.all([other.kill(), same.kill()]);
    },
  );

  it("starts no worker beside one of a previous run that does not end when it is killed", async () => {
    const { pool, job, killed, specs, events, orphan, timers, logger } = setup();
    orphan.stuck = true;
    await pool.cleanupOrphans([job]);
    cleanupProcess(specs).exit(0);
    await pool.cleanupDone();
    unwrap(pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)));
    for (let second = 0; second < 10; second += 1) {
      await settle();
      timers.advance(1_000);
    }
    await settle();
    expect(specs).toHaveLength(1);
    expect(events).toMatchObject([{ type: "progress", progress: { waiting: true } }]);
    expect(logger.records.filter(({ message }) => message.includes("which does not end"))).toHaveLength(1);
    expect(new Set(killed)).toEqual(new Set([111]));
    orphan.runs = false;
    timers.advance(1_000);
    await settle();
    expect(specs).toHaveLength(2);
    expect(specs[1]?.args).toEqual([`${WORKER_JOB_ARG}job-1`]);
  });

  it("starts no cleanup for files left in a root that is no longer configured", async () => {
    const { pool, job, specs } = setup();
    const file = p("/unplugged/out/.fdash-partial-job-1-7");
    expect(await pool.removeLeftFiles([{ jobId: job.id, files: [file] }])).toBe(true);
    expect(specs).toHaveLength(0);
  });

  it("ends a job cancelled while it waits for the cleanup worker without starting it", async () => {
    const { pool, job, specs, events } = setup();
    await pool.cleanupOrphans([job]);
    const handle = unwrap(
      pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)),
    );
    handle.cancel("user");
    await settle();
    expect(events).toEqual([
      { type: "result", status: "cancelled" },
      { type: "exited", reason: "completed", exitCode: null, signal: null },
    ]);
    cleanupProcess(specs).exit(0);
    await settle();
    expect(specs).toHaveLength(1);
  });

  it("ends a job killed while it waits for the cleanup worker, once and without starting it", async () => {
    const { pool, job, specs, events } = setup();
    await pool.cleanupOrphans([job]);
    const handle = unwrap(
      pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)),
    );
    await handle.kill();
    handle.cancel("user");
    cleanupProcess(specs).exit(0);
    await settle();
    expect(events).toEqual([{ type: "exited", reason: "crashed", exitCode: null, signal: null }]);
    expect(specs).toHaveLength(1);
  });

  it("stops a cleanup worker that is still busy after its time limit and starts the waiting job", async () => {
    // R-B1: a walk stuck on a hung mount keeps sending heartbeats, and SIGKILL does not end a
    // process blocked in the kernel; the waiting job starts anyway once the time limit has passed.
    const { pool, job, specs, timers, events, logger } = setup();
    await pool.cleanupOrphans([job]);
    const cleaner = cleanupProcess(specs);
    cleaner.stuck = true;
    unwrap(pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => events.push(event)));
    let finished = false;
    void pool.cleanupDone().then(() => {
      finished = true;
    });
    for (let elapsed = 0; elapsed < DEFAULT_CLEANUP_TIME_LIMIT_MS - 10_000; elapsed += 10_000) {
      cleaner.worker.send({ type: "heartbeat", ts: 0 });
      await settle();
      timers.advance(10_000);
    }
    await settle();
    expect(specs).toHaveLength(1);
    expect(finished).toBe(false);
    cleaner.worker.send({ type: "heartbeat", ts: 0 });
    await settle();
    timers.advance(10_000);
    await settle();
    expect(cleaner.signals).toEqual(["SIGKILL"]);
    expect(finished).toBe(true);
    expect(specs).toHaveLength(2);
    expect(specs[1]?.args).toEqual([`${WORKER_JOB_ARG}job-1`]);
    expect(logger.records).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: expect.stringContaining("took too long") as unknown,
        fields: expect.objectContaining({ timeLimitMs: DEFAULT_CLEANUP_TIME_LIMIT_MS }) as unknown,
      }),
    );
    // A late exit of the stuck process changes nothing.
    cleaner.exit(null, "SIGKILL");
    await settle();
    expect(specs).toHaveLength(2);
  });

  it("kills a cleanup worker that stops responding, and says that it did not end", async () => {
    const { pool, job, specs, timers } = setup();
    const { searched } = await pool.cleanupOrphans([job]);
    timers.advance(15_000);
    await settle();
    expect(cleanupProcess(specs).signals).toEqual(["SIGKILL"]);
    expect(await searched).toBe(false);
    await pool.cleanupDone();
  });

  it.each([true, false])("searches again without a limit on the entries: complete %s", async (complete) => {
    const { pool, job, specs } = setup();
    const [search] = pool.searchAgain([job]);
    expect(search?.jobIds).toEqual(["job-1"]);
    const cleaner = cleanupProcess(specs);
    const received: unknown[] = [];
    cleaner.worker.onMessage((message) => received.push(message));
    cleaner.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received[0]).toMatchObject({
      job: { kind: "cleanup", jobs: [{ jobId: "job-1", unbounded: true }] },
    });
    if (complete) cleaner.worker.send({ type: "result", status: "succeeded" });
    await settle();
    cleaner.exit(complete ? 0 : null, complete ? null : "SIGKILL");
    expect(await search?.searched).toBe(complete);
  });

  it("searches again in one worker for each set of roots, so a dead disk stops no other job", async () => {
    const { pool, job, specs } = setup();
    const copyTo = (id: string, to: string): Job => {
      if (job.plan === undefined) throw new Error("No plan");
      const operations = [{ type: "copy", from: p("/media/a.txt"), to: p(to) } as const];
      return { ...job, id: id as JobId, plan: { ...job.plan, operations } };
    };
    const jobs = [
      job,
      copyTo("job-2", "/usb/a.txt"),
      copyTo("job-3", "/media/b.txt"),
      copyTo("job-4", "/unplugged/a.txt"),
    ];
    const searches = pool.searchAgain(jobs);
    expect(searches.map(({ jobIds }) => jobIds)).toEqual([["job-1", "job-3"], ["job-2"], ["job-4"]]);
    expect(specs).toHaveLength(2);
    const [healthy, dead] = specs.map((spec) => spawned.get(spec));
    const received: unknown[] = [];
    healthy?.worker.onMessage((message) => received.push(message));
    healthy?.worker.send({ type: "ready", protocolVersion: WORKER_PROTOCOL_VERSION });
    await settle();
    expect(received[0]).toMatchObject({
      job: { roots: [{ id: "media" }], jobs: [{ jobId: "job-1" }, { jobId: "job-3" }] },
    });
    healthy?.worker.send({ type: "result", status: "succeeded" });
    await settle();
    healthy?.exit(0);
    // Told while the other one still hangs.
    expect(await searches[0]?.searched).toBe(true);
    // Nothing of a root that is no longer configured can be reached, so its search is over.
    expect(await searches[2]?.searched).toBe(true);
    dead?.exit(null, "SIGKILL");
    expect(await searches[1]?.searched).toBe(false);
  });

  it("runs two second searches at a time, never two on the same root", async () => {
    const { pool, job, specs } = setup();
    const between = (id: string, from: string, to: string): Job => {
      if (job.plan === undefined) throw new Error("No plan");
      const operations = [{ type: "move", from: p(from), to: p(to) } as const];
      return { ...job, id: id as JobId, plan: { ...job.plan, operations } };
    };
    const copies = [
      between("job-2", "/media/a.txt", "/media/b.txt"),
      between("job-3", "/usb/a.txt", "/usb/b.txt"),
      between("job-4", "/media/a.txt", "/usb/b.txt"),
    ];
    const operations = copies.flatMap(({ plan }) => plan?.operations ?? []);
    const both = job.plan === undefined ? job : { ...job, plan: { ...job.plan, operations } };
    const searches = pool.searchAgain([...copies.slice(0, 2), both]);
    expect(searches).toHaveLength(3);
    expect(specs).toHaveLength(2);
    // A job whose search still waits begins only after it.
    unwrap(pool.start({ job: both, recordedSteps: NO_RECORDED_STEPS }, () => undefined));
    await settle();
    expect(specs).toHaveLength(2);
    const processes = () => specs.map((spec) => spawned.get(spec));
    processes()[1]?.exit(null, "SIGKILL");
    expect(await searches[1]?.searched).toBe(false);
    await settle();
    // The other one still uses a root the last one needs.
    expect(specs).toHaveLength(2);
    processes()[0]?.exit(null, "SIGKILL");
    expect(await searches[0]?.searched).toBe(false);
    await settle();
    expect(specs).toHaveLength(3);
    expect(specs[2]?.args?.[0]).toContain("cleanup-again-2");
    processes()[2]?.worker.send({ type: "result", status: "succeeded" });
    await settle();
    processes()[2]?.exit(0);
    expect(await searches[2]?.searched).toBe(true);
    await settle();
    expect(specs).toHaveLength(4);
    expect(specs[3]?.args?.[0]).toBe(`${WORKER_JOB_ARG}job-1`);
  });
});

describe("ForkWorkerPool with a real process", () => {
  it("reports a worker that runs out of memory as crashed, without harm to the server process", async () => {
    const { job } = setup();
    const media = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(1) }).seedDir("/out");
    const pool = new ForkWorkerPool({
      launcher: new ForkProcessLauncher(),
      workerEntry: join(sharedFixtures, "oom-worker.mjs"),
      // A small heap: the blow-up ends in V8's out-of-memory abort within a second.
      runtimeArgs: ["--max-old-space-size=48"],
      env: { FDASH_PROTOCOL_VERSION: String(WORKER_PROTOCOL_VERSION) },
      describeRoot: (rootId) => ({
        id: rootId,
        capabilities: {
          writable: true,
          caseSensitive: true,
          supportsSymlinks: true,
          supportsPosixPermissions: true,
        },
        provider: { type: "local", osPath: "/unused" },
      }),
      roots: new InMemoryRootRegistry([media]),
      logger: new RecordingLogger(),
      timers: SYSTEM_POOL_TIMERS,
      heartbeatIntervalMs: 2_000,
      synchronousFileCalls: true,
      heartbeatTimeoutMs: 20_000,
      cancelGraceMs: 5_000,
      killGraceMs: 3_000,
      verifyCrossDeviceMoveWithChecksum: false,
    });
    const before = process.memoryUsage().rss;
    const exited = await new Promise<WorkerEvent>((resolve) => {
      unwrap(
        pool.start({ job, recordedSteps: NO_RECORDED_STEPS }, (event) => {
          if (event.type === "exited") resolve(event);
        }),
      );
    });
    expect(exited).toMatchObject({ type: "exited", reason: "crashed" });
    // The worker's memory was its own: this process did not grow with it.
    expect(process.memoryUsage().rss - before).toBeLessThan(32 * 1024 * 1024);
  }, 25_000);
});

describe("heartbeatIntervalFor", () => {
  it("fits at least three heartbeats into the timeout and sends one at least every 2 s", () => {
    expect(heartbeatIntervalFor(1_000)).toBe(333);
    expect(heartbeatIntervalFor(3_000)).toBe(1_000);
    expect(heartbeatIntervalFor(15_000)).toBe(2_000);
    for (const seconds of [1, 2, 5, 60]) {
      expect(heartbeatIntervalFor(seconds * 1000) * 3).toBeLessThanOrEqual(seconds * 1000);
    }
  });
});

describe("partialFilePlaces", () => {
  it("names a folder that receives many items once", () => {
    const operations: Operation[] = ["a", "b"].map((name) => ({
      type: "move",
      from: p(`/media/in/${name}`),
      to: p(`/media/out/${name}`),
    }));
    const plan = createPlan({
      id: "plan-places" as PlanId,
      title: "Move",
      origin: { kind: "core" },
      operations,
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-1" as JobId, ownerId: "owner" as UserId, plan, now: 1 });
    expect(partialFilePlaces(job).map(({ dir, deep }) => [dir.toString(), deep])).toEqual([
      ["/media/out", false],
      ["/media/out/a", true],
      ["/media/out/b", true],
    ]);
  });

  it("names the outputs of a plugin operation, where the server may have stopped it", () => {
    const plan = createPlan({
      id: "plan-pack" as PlanId,
      title: "Unpack",
      origin: { kind: "plugin", pluginId: "zip" },
      operations: [
        {
          type: "pluginOperation",
          pluginId: "zip",
          operationId: "unpack",
          input: null,
          inputs: [p("/media/in.zip")],
          declaredOutputs: [p("/media/out/in")],
        },
      ],
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-1" as JobId, ownerId: "owner" as UserId, plan, now: 1 });
    expect(partialFilePlaces(job).map(({ dir, deep }) => [dir.toString(), deep])).toEqual([
      ["/media/out", false],
      ["/media/out/in", true],
    ]);
  });
});

describe("removeExactPartialFiles", () => {
  const setup = () => {
    const media = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(1) })
      .seedFile("/out/.fdash-partial-job-1-1", "left")
      .seedFile("/out/.fdash-partial-job-2-1", "another job's")
      .seedFile("/out/.fdash-partial-job-1-2/user.txt", "in a folder")
      .seedFile("/out/keep.txt", "the user's");
    const remove = (...names: string[]) =>
      removeExactPartialFiles(
        new InMemoryRootRegistry([media]),
        "job-1" as JobId,
        names.map((name) => p(name)),
      );
    return { media, remove };
  };

  it("removes the files without listing their folder, and nothing else", async () => {
    const { media, remove } = setup();
    media.list = async () => err(domainError("IO_ERROR", "Not to be listed"));
    const others = ["/out/.fdash-partial-job-2-1", "/out/.fdash-partial-job-1-2", "/out/keep.txt"];
    const names = ["/out/.fdash-partial-job-1-1", "/gone/.fdash-partial-job-1-1", ...others];
    expect(await remove(...names.map((name) => `/media${name}`))).toEqual({ removed: 1, complete: true });
    expect(media.exists("/out/.fdash-partial-job-1-1")).toBe(false);
    for (const other of others) expect(media.exists(other)).toBe(true);
  });

  it("says when a file could not be removed", async () => {
    const { media, remove } = setup();
    expect(await remove("/usb/.fdash-partial-job-1-1")).toEqual({ removed: 0, complete: false });
    media.remove = async () => err(domainError("IO_ERROR", "Simulated"));
    expect(await remove("/media/out/.fdash-partial-job-1-1")).toEqual({ removed: 0, complete: false });
  });
});

describe("removePartialFiles", () => {
  it("finds a copied folder under the name it got instead of the asked one", async () => {
    const media = new InMemoryVfs({
      rootId: "media" as never,
      clock: new FakeClock(1),
      capabilities: { nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 } },
    })
      .seedFile("/out/a_b/.fdash-partial-job-1-1", "replaced name")
      .seedFile("/out/show (3)/sub/.fdash-partial-job-1-2", "numbered name")
      .seedFile("/out/show (2)", "a file")
      .seedFile("/out/shown/.fdash-partial-job-1-3", "not searched");
    const places = ["a%3Ab", "show"].map((name) => ({ dir: p(`/media/out/${name}`), deep: true }));
    const roots = new InMemoryRootRegistry([media]);
    expect(await removePartialFiles(roots, "job-1" as JobId, places)).toEqual({ removed: 2, complete: true });
    expect(media.exists("/out/shown/.fdash-partial-job-1-3")).toBe(true);
  });

  it("says when it reached its limit of entries", async () => {
    const media = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(1) });
    for (const name of ["a", "b", "c"]) media.seedFile(`/out/${name}`, "x");
    media.seedFile("/out/tree/.fdash-partial-job-1-1", "x");
    const search = (limit?: number) =>
      removePartialFiles(
        new InMemoryRootRegistry([media]),
        "job-1" as JobId,
        [{ dir: p("/media/out"), deep: true }],
        limit,
      );
    expect(await search(2)).toEqual({ removed: 0, complete: false });
    expect(await search(Number.POSITIVE_INFINITY)).toEqual({ removed: 1, complete: true });
  });

  it("says when a folder does not answer, and not when it is gone", async () => {
    const media = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(1) }).seedDir("/out");
    const roots = new InMemoryRootRegistry([media]);
    const gone = { dir: p("/media/gone"), deep: false };
    expect(await removePartialFiles(roots, "job-1" as JobId, [gone])).toEqual({ removed: 0, complete: true });
    const unknown = { dir: p("/usb/out"), deep: false };
    expect(await removePartialFiles(roots, "job-1" as JobId, [unknown])).toMatchObject({ complete: false });
    media.list = async () => err(domainError("IO_ERROR", "Simulated"));
    const out = { dir: p("/media/out"), deep: false };
    expect(await removePartialFiles(roots, "job-1" as JobId, [out])).toMatchObject({ complete: false });
  });

  it("removes only partial files of the job, next to targets and below copied folders", async () => {
    const clock = new FakeClock(1);
    const media = new InMemoryVfs({
      rootId: "media" as never,
      clock,
      capabilities: { supportsSymlinks: true },
    })
      .seedFile("/out/.fdash-partial-job-1-7", "x")
      .seedFile("/out/.fdash-partial-job-2-7", "other job")
      .seedFile("/out/keep.txt", "k")
      .seedFile("/out/tree/deep/.fdash-partial-job-1-9", "y")
      .seedFile("/elsewhere/.fdash-partial-job-1-3", "not searched");
    // A link being copied has a partial name too; what it points to stays.
    unwrap(await media.symlink(p("/media/out/.fdash-partial-job-1-8"), p("/media/out/keep.txt")));
    const roots = new InMemoryRootRegistry([media]);
    const removed = await removePartialFiles(roots, "job-1" as JobId, [
      { dir: p("/media/out"), deep: false },
      { dir: p("/media/out/tree"), deep: true },
    ]);
    expect(removed).toEqual({ removed: 3, complete: true });
    const names = unwrap(await media.list(p("/media/out")))
      .entries.map((entry) => entry.name)
      .sort();
    expect(names).toEqual([".fdash-partial-job-2-7", "keep.txt", "tree"]);
    expect((await media.stat(p("/media/elsewhere/.fdash-partial-job-1-3"))).ok).toBe(true);
  });
});

describe("findWorkerOrphans", () => {
  const children: ReturnType<typeof spawn>[] = [];
  afterEach(() => {
    for (const child of children) child.kill("SIGKILL");
  });

  it.runIf(process.platform === "linux" || process.platform === "win32")(
    "finds a worker by its entry and job marker, not others",
    async () => {
      // The search covers the machine: the job is this run's own, so that no other run's worker matches.
      const job = `j-${randomUUID()}`;
      const child = spawn(process.execPath, [
        "-e",
        "setInterval(() => {}, 1000)",
        "/app/worker.js",
        `--fdash-job=${job}`,
      ]);
      children.push(child);
      await new Promise((resolve) => setTimeout(resolve, 200));
      // At once: listing the processes of a busy Windows machine takes over a second each time.
      const [own, otherJob, otherEntry] = await Promise.all([
        findWorkerOrphans("/app/worker.js", "--fdash-job=", new Set([job])),
        findWorkerOrphans("/app/worker.js", "--fdash-job=", new Set([`${job}-2`])),
        findWorkerOrphans("/other.js", "--fdash-job=", new Set([job])),
      ]);
      expect(own).toEqual([child.pid]);
      expect(otherJob).toEqual([]);
      expect(otherEntry).toEqual([]);
    },
    // Each search starts a PowerShell on Windows: three at once took over 5 s on a busy CI machine.
    20_000,
  );

  it("finds nothing on platforms it cannot list processes on", async () => {
    expect(await findWorkerOrphans("/app/worker.js", "--fdash-job=", new Set(["j1"]), "darwin")).toEqual([]);
  });
});
