import {
  createPluginTaskJob,
  domainError,
  err,
  type JobId,
  OWNER_IDENTITY,
  ok,
  type RootId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { recoverJobs } from "../jobs/job-recovery.ts";
import { JobSaver } from "../jobs/job-saver.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { InMemoryPlanStore } from "../testing/in-memory-plan-store.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { SequentialIdGenerator } from "../testing/sequential-id-generator.ts";
import { testPath as p } from "../testing/test-path.ts";
import { PluginManager } from "./plugin-manager.ts";
import { PluginTasks } from "./plugin-tasks.ts";

/** Allows everything except reading the root `secret`. */
const noSecrets: AccessPolicy = {
  check: async (_identity, _action, resource) =>
    resource.kind === "root" && resource.rootId === "secret"
      ? err(domainError("PERMISSION_DENIED", "Not yours"))
      : ok(),
};

const REPORT = {
  title: "Sizes",
  columns: [{ id: "name", title: "Name", kind: "text" as const }],
  rows: [{ name: "a.txt" }, { name: "b.txt" }],
};

async function setup(options: { readonly fs?: "none" | "read"; readonly plugins?: readonly string[] } = {}) {
  const clock = new FakeClock();
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as RootId, clock }).seedFile("/a.txt", "a").seedDir("/out"),
    new InMemoryVfs({ rootId: "secret" as RootId, clock }),
  ]);
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery(
      (options.plugins ?? ["checksum"]).map((id) =>
        discovered(
          testPluginManifest(id, {
            version: "2.0.0",
            permissions: { fs: options.fs ?? "read", network: [] },
          }),
        ),
      ),
    ),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const jobs = new InMemoryJobRepository();
  const plans = new InMemoryPlanStore(clock);
  const tasks = new PluginTasks({
    plugins,
    roots,
    jobs,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1_000 }),
    access: noSecrets,
    plans,
    ids: new SequentialIdGenerator("plan"),
    limits: { maxWriteFileBytes: 1024, maxUploadBytes: 1024 },
  });
  const pool = new FakeWorkerPool();
  const events = new RecordingEventPublisher();
  const coordinator = new JobCoordinator({
    jobs,
    pool,
    events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
    pluginTasks: tasks,
  });
  return { clock, jobs, plans, tasks, pool, coordinator, events };
}

const task = (pluginVersion = "2.0.0", pluginId = "checksum", id = "job-1") =>
  createPluginTaskJob({
    id: id as JobId,
    ownerId: OWNER_IDENTITY.id,
    task: { pluginId, taskName: "hash", input: { n: 1 }, pluginVersion },
    label: { kind: "plugin", pluginId, title: "Hash" },
    now: 0,
  });
const exit = { type: "exited", reason: "completed", exitCode: 0, signal: null } as const;

describe("plugin tasks as jobs", () => {
  it("starts the worker with the plugin, the roots the owner may read and the caller", async () => {
    const { pool, coordinator, jobs } = await setup();
    unwrap(await coordinator.submit(task()));
    const request = pool.workerFor("job-1" as JobId)?.request;
    expect(request?.pluginTask).toMatchObject({
      plugin: { pluginId: "checksum", version: "2.0.0", serverEntry: "server.js" },
      readableRoots: ["media"],
      caller: { userId: "owner" },
    });
    expect(unwrap(await jobs.get("job-1" as JobId)).status).toBe("running");
  });

  it("gives a plugin without the fs permission no roots", async () => {
    const { pool, coordinator } = await setup({ fs: "none" });
    unwrap(await coordinator.submit(task()));
    expect(pool.workerFor("job-1" as JobId)?.request.pluginTask?.readableRoots).toEqual([]);
  });

  it("runs a task whose plugin changed version with the new version, recorded on the job (OQ-5)", async () => {
    const { pool, coordinator, jobs } = await setup();
    unwrap(await coordinator.submit(task("1.0.0")));
    expect(pool.workerFor("job-1" as JobId)?.request.job.task?.pluginVersion).toBe("2.0.0");
    expect(unwrap(await jobs.get("job-1" as JobId)).task?.pluginVersion).toBe("2.0.0");
  });

  it("fails a task whose plugin is not installed", async () => {
    const { pool, coordinator, jobs } = await setup();
    unwrap(await coordinator.submit(task("2.0.0", "gone")));
    expect(pool.workers).toHaveLength(0);
    const failed = unwrap(await jobs.get("job-1" as JobId));
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "removed" } });
  });

  it("stores the report with the job and keeps its summary in the result", async () => {
    const { pool, coordinator, jobs } = await setup();
    unwrap(await coordinator.submit(task()));
    const worker = pool.workerFor("job-1" as JobId);
    worker?.emit({ type: "result", status: "succeeded", pluginOutput: { report: REPORT } });
    worker?.emit(exit);
    await coordinator.idle();
    const done = unwrap(await jobs.get("job-1" as JobId));
    expect(done.status).toBe("succeeded");
    expect(done.result).toEqual({ report: { title: "Sizes", rows: 2 } });
    expect(unwrap(await jobs.report("job-1" as JobId))).toEqual(REPORT);
  });

  it("checks a task's plan like a core plan and stores it for the preview", async () => {
    const { pool, coordinator, jobs, plans } = await setup();
    unwrap(await coordinator.submit(task()));
    const worker = pool.workerFor("job-1" as JobId);
    const plan = {
      title: "Make",
      operations: [{ type: "mkdir" as const, path: p("/media/new") }],
      conflictPolicy: "skip" as const,
    };
    worker?.emit({ type: "result", status: "succeeded", pluginOutput: { plan } });
    worker?.emit(exit);
    await coordinator.idle();
    const done = unwrap(await jobs.get("job-1" as JobId));
    expect(done.status).toBe("succeeded");
    const planId = done.result?.planId;
    expect(planId).toBeDefined();
    const stored = unwrap(await plans.get(planId ?? ("" as never), OWNER_IDENTITY.id));
    expect(stored.plan).toMatchObject({ title: "Make", origin: { kind: "plugin", pluginId: "checksum" } });
  });

  it("fails the job when the plan touches a root the owner cannot use", async () => {
    const { pool, coordinator, jobs } = await setup();
    unwrap(await coordinator.submit(task()));
    const worker = pool.workerFor("job-1" as JobId);
    const plan = {
      title: "Sneak",
      operations: [{ type: "mkdir" as const, path: p("/nowhere/x") }],
      conflictPolicy: "skip" as const,
    };
    worker?.emit({ type: "result", status: "succeeded", pluginOutput: { plan } });
    worker?.emit(exit);
    await coordinator.idle();
    const done = unwrap(await jobs.get("job-1" as JobId));
    expect(done.status).toBe("failed");
    expect(done.result?.planId).toBeUndefined();
  });

  it("fails a report with more rows than allowed", async () => {
    const { tasks } = await setup();
    const rows = Array.from({ length: 10_001 }, (_, index) => ({ name: String(index) }));
    const result = await tasks.complete(task(), { report: { ...REPORT, rows } });
    expect(result.ok ? undefined : result.error.code).toBe("PLUGIN_ERROR");
  });

  it("marks an interrupted task of a removed plugin not resumable after a restart", async () => {
    const { jobs, tasks, clock } = await setup();
    for (const item of [task("2.0.0", "checksum", "job-kept"), task("2.0.0", "gone", "job-lost")]) {
      unwrap(await jobs.save({ ...item, status: "running", startedAt: 1 }));
    }
    const deps = {
      jobs,
      pool: new FakeWorkerPool(),
      events: new RecordingEventPublisher(),
      clock,
      logger: new RecordingLogger(),
      limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
      pluginTasks: tasks,
    };
    await recoverJobs(deps, new JobSaver(deps));
    const kept = unwrap(await jobs.get("job-kept" as JobId));
    const lost = unwrap(await jobs.get("job-lost" as JobId));
    expect(kept.status).toBe("interrupted");
    expect(kept.notResumable).toBeUndefined();
    expect(lost.notResumable?.reason).toBe("The plugin 'gone' was removed");
  });
});
