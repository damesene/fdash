import {
  createDownloadJob,
  type DownloadRun,
  type Job,
  type JobId,
  OWNER_USER_ID,
  ok,
  parseEntryName,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { IncomingBinaryStream } from "../ports/message-transport.ts";
import { ByteSourceError } from "../ports/vfs-provider.ts";
import type { PlanPluginsLaunch } from "../ports/worker-pool.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { DOWNLOAD_CLAIM_MS } from "./download-jobs.ts";
import { JobCoordinator } from "./job-coordinator.ts";
import { recoverJobs } from "./job-recovery.ts";
import { JobSaver } from "./job-saver.ts";

const run: DownloadRun = {
  pluginId: "archive-zip",
  operationId: "pack",
  sources: [unwrap(VfsPath.parseText("/media/photos"))],
  fileName: unwrap(parseEntryName("photos.zip")),
  mime: "application/zip",
};

const launch: PlanPluginsLaunch = {
  plugins: [
    {
      plugin: {
        pluginId: "archive-zip",
        version: "1.3.0",
        location: "/plugins/archive-zip",
        serverEntry: "dist/server.js",
        runtime: "js",
      },
      providers: [],
      operationOutputs: { pack: "file", unpack: "directory" },
    },
  ],
  caller: { userId: OWNER_USER_ID, displayName: "Owner" },
};

const pluginTasks = {
  preparePlan: async () => ok(launch),
} as unknown as PluginTaskSupport;

const exit = { type: "exited", reason: "completed", exitCode: 0, signal: null } as const;

/** An incoming stream of `chunks` that fails at the end when `abort` is set. */
function stream(chunks: readonly string[], options: { abort?: boolean } = {}) {
  const state = { cancelled: false };
  const incoming: IncomingBinaryStream = {
    id: 1,
    cancel: () => {
      state.cancelled = true;
    },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield Uint8Array.from(chunk, (char) => char.charCodeAt(0));
      if (options.abort === true) throw new Error("aborted");
    },
  };
  return { incoming, state };
}

async function read(bytes: AsyncIterable<Uint8Array>): Promise<string> {
  let text = "";
  for await (const chunk of bytes) text += String.fromCharCode(...chunk);
  return text;
}

function setup() {
  const jobs = new InMemoryJobRepository();
  const pool = new FakeWorkerPool();
  const clock = new FakeClock();
  const coordinator = new JobCoordinator({
    jobs,
    pool,
    events: new RecordingEventPublisher(),
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
    pluginTasks,
  });
  const status = async (id: JobId) => unwrap(await jobs.get(id)).status;
  let next = 0;
  const create = async (): Promise<Job> => {
    next += 1;
    const job = unwrap(
      createDownloadJob({ id: `dl-${next}` as JobId, ownerId: OWNER_USER_ID, run, now: clock.now() }),
    );
    return unwrap(await coordinator.downloads.createDownload(job, run));
  };
  return { jobs, pool, clock, coordinator, status, create };
}

describe("download jobs", () => {
  it("wait unclaimed without a worker, then run the plugin operation and stream its file", async () => {
    const { pool, coordinator, status, create } = setup();
    const job = await create();
    expect(await status(job.id)).toBe("queued");
    expect(pool.workers).toHaveLength(0);
    const file = unwrap(await coordinator.downloads.claimDownload(job.id, OWNER_USER_ID));
    expect(file).toMatchObject({ fileName: "photos.zip", mime: "application/zip" });
    expect(await status(job.id)).toBe("running");
    const worker = pool.workerFor(job.id);
    // The worker runs the operation as the download output kind, with the run's items.
    expect(worker?.request.download?.run).toEqual(run);
    expect(worker?.request.download?.plugins.plugins[0]?.operationOutputs).toEqual({
      pack: "download",
      unpack: "directory",
    });
    const reading = read(file.bytes);
    worker?.emit({ type: "download", stream: stream(["PK", "zip"]).incoming });
    expect(await reading).toBe("PKzip");
    worker?.emit({ type: "result", status: "succeeded" });
    worker?.emit(exit);
    await coordinator.idle();
    expect(await status(job.id)).toBe("succeeded");
    // A download is fetched once.
    const again = await coordinator.downloads.claimDownload(job.id, OWNER_USER_ID);
    expect(again.ok ? "fetched" : again.error.code).toBe("INVALID_TRANSITION");
  });

  it("are not found for another user, and cancel before their browser fetched them", async () => {
    const { coordinator, status, create } = setup();
    const job = await create();
    const other = await coordinator.downloads.claimDownload(job.id, "someone" as never);
    expect(other.ok ? "claimed" : other.error.code).toBe("NOT_FOUND");
    unwrap(await coordinator.cancel(job.id));
    expect(await status(job.id)).toBe("cancelled");
    const late = await coordinator.downloads.claimDownload(job.id, OWNER_USER_ID);
    expect(late.ok ? "claimed" : late.error.code).toBe("INVALID_TRANSITION");
  });

  it("fail the bytes with the job's error when the job ends without its file or the stream aborts", async () => {
    const { pool, coordinator, status, create } = setup();
    const job = await create();
    const file = unwrap(await coordinator.downloads.claimDownload(job.id, OWNER_USER_ID));
    const reading = read(file.bytes).catch((error: unknown) => error);
    const worker = pool.workerFor(job.id);
    worker?.emit({
      type: "result",
      status: "failed",
      error: { code: "PLUGIN_ERROR", message: "no" },
    } as never);
    worker?.emit(exit);
    await coordinator.idle();
    expect(await status(job.id)).toBe("failed");
    const failure = await reading;
    expect(failure).toBeInstanceOf(ByteSourceError);
    expect((failure as ByteSourceError).error.code).toBe("PLUGIN_ERROR");

    const second = await create();
    const secondFile = unwrap(await coordinator.downloads.claimDownload(second.id, OWNER_USER_ID));
    const secondReading = read(secondFile.bytes).catch((error: unknown) => error);
    const secondWorker = pool.workerFor(second.id);
    secondWorker?.emit({ type: "download", stream: stream(["PK"], { abort: true }).incoming });
    secondWorker?.emit({
      type: "result",
      status: "failed",
      error: { code: "IO_ERROR", message: "disk" },
    } as never);
    secondWorker?.emit(exit);
    const aborted = await secondReading;
    expect(aborted).toBeInstanceOf(ByteSourceError);
    expect((aborted as ByteSourceError).error.code).toBe("IO_ERROR");
  });

  it("cancel the job when the browser stops reading before the end", async () => {
    const { pool, coordinator, status, create } = setup();
    const job = await create();
    const file = unwrap(await coordinator.downloads.claimDownload(job.id, OWNER_USER_ID));
    const worker = pool.workerFor(job.id);
    const { incoming, state } = stream(["PK", "more", "rest"]);
    worker?.emit({ type: "download", stream: incoming });
    for await (const _chunk of file.bytes) break;
    await coordinator.idle();
    expect(state.cancelled).toBe(true);
    expect(await status(job.id)).toBe("cancelling");
    expect(worker?.cancelReasons.length).toBeGreaterThan(0);
    worker?.emit({ type: "exited", reason: "killedAfterCancel", exitCode: null, signal: "SIGKILL" });
    await coordinator.idle();
    expect(await status(job.id)).toBe("cancelled");
  });

  it("expire when their browser never fetches them", async () => {
    const { clock, coordinator, status, create } = setup();
    const old = await create();
    clock.advance(DOWNLOAD_CLAIM_MS);
    const fresh = await create();
    clock.advance(1);
    expect(
      unwrap(await coordinator.downloads.expireUnclaimedDownloads(clock.now() - DOWNLOAD_CLAIM_MS)),
    ).toBe(1);
    expect(await status(old.id)).toBe("failed");
    expect(await status(fresh.id)).toBe("queued");
  });

  it("fail, queued or running, when the server restarts: their browser request is gone", async () => {
    const { jobs, pool, clock, coordinator, create } = setup();
    const waiting = await create();
    const running = await create();
    unwrap(await coordinator.downloads.claimDownload(running.id, OWNER_USER_ID));
    const saver = new JobSaver({
      jobs,
      events: new RecordingEventPublisher(),
      clock,
      logger: new RecordingLogger(),
    });
    const runnable = unwrap(await recoverJobs({ jobs, pool, clock, logger: new RecordingLogger() }, saver));
    expect(runnable).toEqual([]);
    for (const id of [waiting.id, running.id]) {
      expect(unwrap(await jobs.get(id))).toMatchObject({
        status: "failed",
        error: { code: "DOWNLOAD_INTERRUPTED", details: { reason: "serverRestarted" } },
      });
    }
  });
});
