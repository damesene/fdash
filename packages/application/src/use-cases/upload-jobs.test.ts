import {
  createUploadJob,
  type Job,
  type JobId,
  OWNER_IDENTITY,
  parseEntryName,
  parseUserId,
  type UploadRun,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { UPLOAD_PROGRESS_INTERVAL_MS } from "../jobs/upload-jobs.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { decodeUtf8, encodeUtf8 } from "../testing/utf8.ts";
import { createUseCases } from "./use-cases.ts";

const n = (text: string) => unwrap(parseEntryName(text));
const LIMITS = { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 };

async function* bytes(...parts: string[]): ByteSource {
  for (const part of parts) yield encodeUtf8(part);
}

/** A source that sends `first`, then waits until `release` before sending `rest`. */
function held(first: string, rest: string) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sentFirst: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    sentFirst = resolve;
  });
  async function* source(): ByteSource {
    yield encodeUtf8(first);
    sentFirst();
    await gate;
    yield encodeUtf8(rest);
  }
  return { source: source(), started, release: () => release() };
}

function setup(capabilities: ConstructorParameters<typeof InMemoryVfs>[0]["capabilities"] = {}) {
  const clock = new FakeClock(1000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities })
    .seedFile("/up/a.txt", "old")
    .seedDir("/up/photos");
  const roots = new InMemoryRootRegistry([media]);
  const base = jobTestDeps(clock);
  const coordinator = new JobCoordinator({
    jobs: base.jobs,
    pool: new FakeWorkerPool(),
    events: base.events,
    clock,
    logger: new RecordingLogger(),
    limits: LIMITS,
  });
  const useCases = createUseCases({
    ...base,
    scheduler: coordinator,
    uploads: coordinator.uploads,
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
    limits: { maxWriteFileBytes: 1024, maxUploadBytes: 100 },
  });
  const run = (input: Partial<UploadRun>): UploadRun => ({
    target: p("/media/up"),
    files: [],
    folders: [],
    conflictPolicy: "ask",
    ...input,
  });
  const start = async (input: Partial<UploadRun>): Promise<Job> => {
    const outcome = unwrap(await useCases.createUploadJob.execute(OWNER_IDENTITY, run(input)));
    if (outcome.kind !== "started") throw new Error(`Not started: ${JSON.stringify(outcome)}`);
    return outcome.job;
  };
  const send = (id: JobId, index: number, data: ByteSource, request?: CancellationSignal) =>
    useCases.sendUploadFile.execute(OWNER_IDENTITY, id, index, data, request);
  const stored = async (id: JobId) => unwrap(await base.jobs.get(id));
  const text = async (path: string) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of unwrap(await media.read(p(path)))) chunks.push(chunk);
    return decodeUtf8(new Uint8Array(chunks.flatMap((chunk) => [...chunk])));
  };
  const names = async (path: string) =>
    unwrap(await media.list(p(path)))
      .entries.map((entry) => entry.name as string)
      .sort();
  return { clock, media, base, coordinator, useCases, run, start, send, stored, text, names };
}

/** The HTTP request's signal: it aborts when the browser goes away. */
class TestRequest {
  readonly #listeners = new Set<() => void>();
  readonly signal: CancellationSignal = {
    aborted: false,
    addEventListener: (_type, listener) => this.#listeners.add(listener),
    removeEventListener: (_type, listener) => this.#listeners.delete(listener),
  };

  abort(): void {
    (this.signal as { aborted: boolean }).aborted = true;
    for (const listener of this.#listeners) listener();
  }
}

describe("upload jobs", () => {
  it("run as one job: created running, files received in order with progress, done after the last", async () => {
    const { base, clock, start, send, stored, text, coordinator } = setup();
    const job = await start({
      files: [
        { path: [n("b.txt")], size: 4 },
        { path: [n("c.txt")], size: 2 },
      ],
    });
    expect(job).toMatchObject({ kind: "upload", status: "running", startedAt: 1000 });
    expect(job.label).toEqual({
      kind: "upload",
      items: { names: [n("b.txt"), n("c.txt")], count: 2 },
      target: p("/media/up"),
    });
    expect((await stored(job.id)).status).toBe("running");
    clock.advance(UPLOAD_PROGRESS_INTERVAL_MS);
    const first = unwrap(await send(job.id, 0, bytes("BB", "BB")));
    expect(first.progress).toMatchObject({ bytesDone: 4, bytesTotal: 6, itemsDone: 1, itemsTotal: 2 });
    expect(coordinator.live(job.id)?.job.progress.itemsDone).toBe(1);
    expect(base.events.ofType("job.progress").length).toBeGreaterThan(0);
    const last = unwrap(await send(job.id, 1, bytes("CC")));
    expect(last.status).toBe("succeeded");
    expect(await stored(job.id)).toMatchObject({
      status: "succeeded",
      progress: { bytesDone: 6, itemsDone: 2 },
      finishedAt: 1000 + UPLOAD_PROGRESS_INTERVAL_MS,
    });
    expect(await text("/media/up/b.txt")).toBe("BBBB");
    expect(await text("/media/up/c.txt")).toBe("CC");
    expect(base.events.ofType("job.updated").map((event) => event.job.status)).toEqual([
      "running",
      "succeeded",
    ]);
  });

  it("asks about existing names before anything is created, then starts with the user's choice", async () => {
    const { useCases, run, names, send, text } = setup();
    const files = [
      { path: [n("new.txt")], size: 1 },
      { path: [n("a.txt")], size: 3 },
    ];
    const asked = unwrap(
      await useCases.createUploadJob.execute(OWNER_IDENTITY, run({ files, folders: [[n("made")]] })),
    );
    expect(asked).toEqual({ kind: "exists", files: [1] });
    // Nothing was created: no job, no folder.
    expect(await names("/media/up")).toEqual(["a.txt", "photos"]);
    const renamed = unwrap(
      await useCases.createUploadJob.execute(OWNER_IDENTITY, run({ files, conflictPolicy: "rename" })),
    );
    if (renamed.kind !== "started") throw new Error("not started");
    unwrap(await send(renamed.job.id, 0, bytes("N")));
    unwrap(await send(renamed.job.id, 1, bytes("NEW")));
    expect(await text("/media/up/a.txt")).toBe("old");
    expect(await text("/media/up/a (2).txt")).toBe("NEW");
  });

  it("creates a dropped folder tree, empty folders too, as part of one job", async () => {
    const { start, send, names, stored } = setup();
    const job = await start({
      folders: [[n("trip"), n("empty")]],
      files: [
        { path: [n("trip"), n("day1"), n("a.jpg")], size: 1 },
        { path: [n("photos"), n("b.jpg")], size: 1 },
      ],
    });
    expect(job.label).toMatchObject({ items: { names: [n("trip"), n("photos")], count: 2 } });
    expect(await names("/media/up/trip")).toEqual(["day1", "empty"]);
    unwrap(await send(job.id, 0, bytes("A")));
    unwrap(await send(job.id, 1, bytes("B")));
    expect(await names("/media/up/trip/day1")).toEqual(["a.jpg"]);
    expect(await names("/media/up/photos")).toEqual(["b.jpg"]);
    expect((await stored(job.id)).status).toBe("succeeded");
  });

  it("is done at once when it only creates folders", async () => {
    const { start, names } = setup();
    const job = await start({ folders: [[n("only")]] });
    expect(job.status).toBe("succeeded");
    expect(await names("/media/up")).toContain("only");
  });

  it("refuses a file larger than uploads allow and a file where a folder goes, before any job", async () => {
    const { useCases, run, base } = setup();
    const large = await useCases.createUploadJob.execute(
      OWNER_IDENTITY,
      run({ files: [{ path: [n("x")], size: 101 }] }),
    );
    expect(!large.ok && large.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { reason: "tooLarge" },
    });
    const clash = await useCases.createUploadJob.execute(
      OWNER_IDENTITY,
      run({ files: [{ path: [n("a.txt"), n("inside.txt")], size: 1 }] }),
    );
    expect(!clash.ok && clash.error.code).toBe("ALREADY_EXISTS");
    expect(unwrap(await base.jobs.list({ owner: "all" }))).toEqual([]);
  });

  it("refuses a name the target root cannot store before creating anything (G45)", async () => {
    const { useCases, run, base, media } = setup({
      nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 },
    });
    const refused = await useCases.createUploadJob.execute(
      OWNER_IDENTITY,
      run({ files: [{ path: [n("new"), n("what?.txt")], size: 1 }], folders: [[n("new")]] }),
    );
    expect(!refused.ok && refused.error).toMatchObject({
      code: "INVALID_NAME",
      details: { path: "/media/up/new/what?.txt", problem: "reservedCharacter", suggestedName: "what_.txt" },
    });
    expect(media.exists("/up/new")).toBe(false);
    expect(unwrap(await base.jobs.list({ owner: "all" }))).toEqual([]);
  });

  it("cancelled mid-file: the write stops, its temporary file goes, the job is cancelled and later files are refused", async () => {
    const { start, send, coordinator, stored, names } = setup();
    const job = await start({
      files: [
        { path: [n("big.bin")], size: 10 },
        { path: [n("next.bin")], size: 1 },
      ],
    });
    const source = held("12345", "67890");
    const sending = send(job.id, 0, source.source);
    await source.started;
    expect(await names("/media/up")).toEqual(["a.txt", "photos"]);
    unwrap(await coordinator.cancel(job.id));
    expect((await stored(job.id)).status).toBe("cancelling");
    source.release();
    const result = await sending;
    expect(!result.ok && result.error.code).toBe("CANCELLED");
    expect(await stored(job.id)).toMatchObject({ status: "cancelled" });
    expect(await names("/media/up")).toEqual(["a.txt", "photos"]);
    const later = await send(job.id, 1, bytes("x"));
    expect(!later.ok && later.error.code).toBe("INVALID_TRANSITION");
  });

  it("cancelled between files: ends at once", async () => {
    const { start, send, coordinator, stored } = setup();
    const job = await start({
      files: [
        { path: [n("1")], size: 1 },
        { path: [n("2")], size: 1 },
      ],
    });
    unwrap(await send(job.id, 0, bytes("1")));
    unwrap(await coordinator.cancel(job.id));
    expect(await stored(job.id)).toMatchObject({ status: "cancelled", progress: { itemsDone: 1 } });
  });

  it("fails with a clear reason when the browser goes away mid-file", async () => {
    const { start, send, stored, names } = setup();
    const job = await start({ files: [{ path: [n("cut.bin")], size: 10 }] });
    const source = held("12345", "67890");
    const request = new TestRequest();
    const sending = send(job.id, 0, source.source, request.signal);
    await source.started;
    request.abort();
    source.release();
    expect((await sending).ok).toBe(false);
    expect(await stored(job.id)).toMatchObject({
      status: "failed",
      error: { code: "UPLOAD_INTERRUPTED", details: { reason: "clientGone" } },
    });
    expect(await names("/media/up")).toEqual(["a.txt", "photos"]);
  });

  it("fails a running upload when the server starts again: it cannot be resumed", async () => {
    const { base, clock, start } = setup();
    const job = await start({ files: [{ path: [n("x")], size: 1 }] });
    const restarted = new JobCoordinator({
      jobs: base.jobs,
      pool: new FakeWorkerPool(),
      events: base.events,
      clock,
      logger: new RecordingLogger(),
      limits: LIMITS,
    });
    unwrap(await restarted.start());
    expect(unwrap(await base.jobs.get(job.id))).toMatchObject({
      status: "failed",
      error: { code: "UPLOAD_INTERRUPTED", details: { reason: "serverRestarted" } },
    });
  });

  it("answers a repeated start and a repeated file without acting twice; files go in order", async () => {
    const { coordinator, run, send, text, clock } = setup();
    const upload = run({
      files: [
        { path: [n("once.txt")], size: 1 },
        { path: [n("twice.txt")], size: 1 },
      ],
    });
    const job = unwrap(
      createUploadJob({ id: "u1" as JobId, ownerId: OWNER_IDENTITY.id, run: upload, now: clock.now() }),
    );
    const first = unwrap(await coordinator.uploads.startUpload(job, upload));
    const again = unwrap(await coordinator.uploads.startUpload(job, upload));
    expect(again).toEqual(first);
    const early = await send(job.id, 1, bytes("2"));
    expect(!early.ok && early.error.code).toBe("VALIDATION_ERROR");
    unwrap(await send(job.id, 0, bytes("1")));
    unwrap(await send(job.id, 0, bytes("other")));
    expect(await text("/media/up/once.txt")).toBe("1");
  });

  it("looks missing to another user", async () => {
    const { start, useCases } = setup();
    const job = await start({ files: [{ path: [n("mine")], size: 1 }] });
    const other = { ...OWNER_IDENTITY, id: unwrap(parseUserId("someone-else")) };
    const sent = await useCases.sendUploadFile.execute(other, job.id, 0, bytes("x"));
    expect(!sent.ok && sent.error.code).toBe("NOT_FOUND");
  });
});
