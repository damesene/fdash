import { createPluginTaskJob, type JobId, OWNER_IDENTITY, ok, unwrap, type VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeJobScheduler } from "../testing/fake-job-control.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import {
  discovered,
  FakePluginHostPool,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { DEFAULT_CRASH_POLICY } from "./crash-policy.ts";
import { PluginHostCoordinator } from "./plugin-host-coordinator.ts";
import { PluginManager } from "./plugin-manager.ts";
import { stoppingPluginDirectory } from "./plugin-shutdown.ts";

const PING = {
  method: "commands.invoke",
  commandId: "echo.ping",
  context: { selection: [], layout: "dual", pointer: "fine" },
} as const;

/**
 * A plugin that cannot run any more stops all its work the same way, whether the owner disabled
 * it, its crashes did, or its handshake refused it (brief 8.4, 8.10; M5-6).
 */
async function setup() {
  const clock = new FakeClock(0);
  const pool = new FakePluginHostPool();
  const events = new RecordingEventPublisher();
  const logger = new RecordingLogger();
  const offer = { sdkVersions: ["0.1.0"], capabilities: ["commands"] };
  const manager = new PluginManager({
    discovery: new InMemoryPluginDiscovery([discovered(testPluginManifest("echo"))]),
    state: new InMemoryPluginStateRepository(),
    events,
    logger: new RecordingLogger(),
    offer,
  });
  unwrap(await manager.load());
  const jobs = new InMemoryJobRepository();
  const scheduler = new FakeJobScheduler(jobs);
  const closedMounts: string[] = [];
  const coordinator: PluginHostCoordinator = new PluginHostCoordinator({
    pool,
    plugins: stoppingPluginDirectory(
      manager,
      () => ({
        jobs,
        scheduler,
        pluginHosts: coordinator,
        resolver: {
          closeMountsOf: async (pluginId: string): Promise<readonly VfsPath[]> => {
            closedMounts.push(pluginId);
            return [p("/media/a.zip//echo.zip:/")];
          },
        },
        events,
      }),
      logger,
    ),
    clock,
    logger: new RecordingLogger(),
    offer,
    limits: { callTimeoutMs: 5_000, idleMs: 60_000, crashPolicy: DEFAULT_CRASH_POLICY },
  });
  await jobs.save({
    ...createPluginTaskJob({
      id: "task" as JobId,
      ownerId: OWNER_IDENTITY.id,
      task: { pluginId: "echo", taskName: "hash", input: null, pluginVersion: "1.0.0" },
      label: { kind: "plugin", pluginId: "echo", title: "task" },
      now: 0,
    }),
    status: "running",
  });
  const call = () => coordinator.call("echo", PING, OWNER_IDENTITY);
  return { clock, pool, manager, jobs, scheduler, closedMounts, events, logger, call };
}

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

describe("stopping a plugin's work", () => {
  it("cancels its jobs and closes its mounts after an auto-disable", async () => {
    const { clock, pool, manager, scheduler, closedMounts, events, call } = await setup();
    for (const wait of [1_000, 5_000, 0]) {
      await call();
      pool.crash("echo");
      await settle();
      clock.advance(wait);
    }
    expect(unwrap(await manager.get("echo")).status).toBe("autoDisabled");
    expect([...scheduler.cancelled]).toEqual(["task"]);
    expect(closedMounts).toEqual(["echo"]);
    expect(events.ofType("mounts.closed")).toHaveLength(1);
  });

  it("cancels its jobs and closes its mounts when its handshake refuses it", async () => {
    const { pool, manager, scheduler, closedMounts, call } = await setup();
    pool.hello.set("echo", ok({ sdkVersion: "0.2.0", requires: [], uses: [] }));
    expect((await call()).ok).toBe(false);
    expect(unwrap(await manager.get("echo")).status).toBe("failed");
    await settle();
    expect([...scheduler.cancelled]).toEqual(["task"]);
    expect(closedMounts).toEqual(["echo"]);
  });

  it("logs the plugin whose work could not be stopped", async () => {
    const { pool, jobs, logger, call } = await setup();
    pool.hello.set("echo", ok({ sdkVersion: "0.2.0", requires: [], uses: [] }));
    jobs.list = () => Promise.reject(new Error("The database is closed"));
    expect((await call()).ok).toBe(false);
    await settle();
    expect(logger.records.filter(({ level }) => level === "error")).toEqual([
      {
        level: "error",
        message: "Could not stop a plugin's work",
        fields: { pluginId: "echo", error: "Error: The database is closed" },
      },
    ]);
  });

  it("leaves everything running while the plugin only backs off", async () => {
    const { pool, scheduler, closedMounts, call } = await setup();
    await call();
    pool.crash("echo");
    await settle();
    expect([...scheduler.cancelled]).toEqual([]);
    expect(closedMounts).toEqual([]);
  });
});
