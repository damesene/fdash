import { DEFAULT_CRASH_POLICY } from "@fdash-app/application";
import {
  discovered,
  FakeClock,
  FakeIdentityProvider,
  FakePluginHostPool,
  FakeUrlSigner,
  FakeWorkerPool,
  FixedAccessPolicy,
  InMemoryJobRepository,
  InMemoryPlanStore,
  InMemoryPluginAssetReader,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingEventPublisher,
  RecordingLogger,
  SequentialIdGenerator,
  testPath,
  testPluginManifest,
} from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  createPluginTaskJob,
  type JobId,
  OWNER_IDENTITY,
  ok,
  type PlanId,
  type RootId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { createCore } from "./create-core.ts";

const MOUNT = testPath("/media/a.zip//zip.zip:/");
const COPY = {
  type: "copy",
  from: testPath("/media/a.zip//zip.zip:/x.txt"),
  to: testPath("/media/out/x.txt"),
} as const;
const TASK = "job-task" as JobId;
/** Longer than every backoff of the crash policy. */
const AFTER_BACKOFF_MS = 6_000;

/** A core with the plugin `zip`, whose host never answers when a file is opened as a folder. */
async function setup() {
  const clock = new FakeClock();
  const hosts = new FakePluginHostPool();
  hosts.behaviour = ({ call }) => (call.method === "vfs.open" ? "timeout" : ok(undefined));
  const pool = new FakeWorkerPool();
  const jobs = new InMemoryJobRepository();
  const events = new RecordingEventPublisher();
  const logger = new RecordingLogger();
  const base = testPluginManifest("zip");
  const manifest = testPluginManifest("zip", {
    contributes: {
      ...base.contributes,
      vfsProviders: [{ id: "zip", label: "Zip", extensions: [".zip"], signatures: [] }],
    },
  });
  const core = createCore({
    roots: new InMemoryRootRegistry([
      new InMemoryVfs({ rootId: "media" as RootId, clock }).seedFile("/a.zip", "zip").seedDir("/out"),
    ]),
    identity: new FakeIdentityProvider(OWNER_IDENTITY),
    access: new FixedAccessPolicy("allow"),
    logger,
    clock,
    ids: new SequentialIdGenerator("id"),
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([], {}),
    userDataDefinitions: [],
    jobs,
    plans: new InMemoryPlanStore(clock),
    pool,
    events,
    limits: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 4,
      fastLaneSlots: 2,
      maxWriteFileBytes: 1024,
      maxUploadBytes: 1024,
      jobRetentionMs: 60_000,
      draftExpiryMs: 60_000,
    },
    plugins: {
      discovery: new InMemoryPluginDiscovery([discovered(manifest)]),
      state: new InMemoryPluginStateRepository(),
      hosts,
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
      limits: { callTimeoutMs: 5_000, idleMs: 60_000, crashPolicy: DEFAULT_CRASH_POLICY },
      assets: new InMemoryPluginAssetReader(),
      urlSigner: new FakeUrlSigner(),
    },
  });
  unwrap(await core.plugins.load());
  const list = () => core.useCases.listDirectory.execute(OWNER_IDENTITY, MOUNT, { showHidden: true });
  return {
    core,
    pool,
    jobs,
    events,
    logger,
    list,
    pluginStatus: async () => unwrap(await core.plugins.get("zip")).status,
    job: async (id: JobId) => unwrap(await jobs.get(id)),
    refuseAtHandshake: () => hosts.hello.set("zip", ok({ sdkVersion: "0.2.0", requires: [], uses: [] })),
    /** Two of the three failures that disable the plugin. */
    async failTwice() {
      for (let failure = 0; failure < 2; failure += 1) {
        expect(await answerOf(list())).toMatchObject({ ok: false });
        clock.advance(AFTER_BACKOFF_MS);
      }
      expect(unwrap(await core.plugins.get("zip")).status).toBe("enabled");
    },
    /** Starts a task of the plugin. */
    async startTask() {
      const job = createPluginTaskJob({
        id: TASK,
        ownerId: OWNER_IDENTITY.id,
        task: { pluginId: "zip", taskName: "sort", input: null, pluginVersion: "1.0.0" },
        label: { kind: "plugin", pluginId: "zip", title: "Sort" },
        now: 0,
      });
      unwrap(await core.coordinator.submit(job));
    },
    /** The task's worker ends with a plan that copies out of the plugin's own mount. */
    endTask() {
      const worker = pool.workerFor(TASK);
      const plan = { title: "Copy", operations: [COPY], conflictPolicy: "skip" } as const;
      worker?.emit({ type: "result", status: "succeeded", pluginOutput: { plan } });
      worker?.emit({ type: "exited", reason: "completed", exitCode: 0, signal: null });
    },
  };
}

/**
 * What `promise` answers, or `"never"`. Nothing in these tests waits for time or I/O, so a promise that is
 * still pending when every step had its turn waits for something that will not come.
 */
async function answerOf<T>(promise: Promise<T>): Promise<T | "never"> {
  let answer: T | "never" = "never";
  void promise.then((value) => {
    answer = value;
  });
  for (let turn = 0; turn < 1_000; turn += 1) await Promise.resolve();
  return answer;
}

const TIMED_OUT = { ok: false, error: { code: "PLUGIN_ERROR", details: { reason: "timeout" } } };
const REFUSED = { ok: false, error: { code: "PLUGIN_ERROR", details: { reason: "handshake" } } };

/**
 * A plugin that can no longer run is reported from inside a plugin call. Stopping its work needs the
 * job chain and the mounts being opened, which the caller of that call may hold.
 */
describe("stopping a plugin's work from inside a call to it", () => {
  it("ends a task whose plan needs the mount that disables its plugin", async () => {
    const { core, failTwice, startTask, endTask, job, pluginStatus } = await setup();
    await failTwice();
    await startTask();
    endTask();
    expect(await answerOf(core.coordinator.idle())).toBeUndefined();
    expect(await job(TASK)).toMatchObject({ status: "failed", error: TIMED_OUT.error });
    expect(await pluginStatus()).toBe("autoDisabled");
  });

  it("ends a task whose plan waits for the same mount as the listing that disables its plugin", async () => {
    const { core, failTwice, startTask, endTask, list, job, pluginStatus } = await setup();
    await failTwice();
    await startTask();
    const listing = answerOf(list());
    endTask();
    expect(await listing).toMatchObject(TIMED_OUT);
    expect(await answerOf(core.coordinator.idle())).toBeUndefined();
    expect(await job(TASK)).toMatchObject({ status: "failed", error: TIMED_OUT.error });
    expect(await pluginStatus()).toBe("autoDisabled");
  });

  it("ends a task whose plan starts a plugin that the handshake refuses", async () => {
    const { core, refuseAtHandshake, startTask, endTask, job, pluginStatus } = await setup();
    refuseAtHandshake();
    await startTask();
    endTask();
    expect(await answerOf(core.coordinator.idle())).toBeUndefined();
    expect(await job(TASK)).toMatchObject({ status: "failed", error: REFUSED.error });
    expect(await pluginStatus()).toBe("failed");
  });

  it("answers the listing of a mount in a tab that disables its plugin, and closes the mount", async () => {
    const { core, failTwice, list, events, pluginStatus } = await setup();
    await failTwice();
    core.mounts.setClientMounts("tab", [MOUNT]);
    expect(await answerOf(list())).toMatchObject(TIMED_OUT);
    expect(await pluginStatus()).toBe("autoDisabled");
    expect(events.ofType("mounts.closed")).toEqual([
      { type: "mounts.closed", roots: [MOUNT], reason: "pluginUnavailable" },
    ]);
  });

  it("answers the listing of a mount in a tab whose plugin the handshake refuses", async () => {
    const { core, refuseAtHandshake, list, events, pluginStatus } = await setup();
    refuseAtHandshake();
    core.mounts.setClientMounts("tab", [MOUNT]);
    expect(await answerOf(list())).toMatchObject(REFUSED);
    expect(await pluginStatus()).toBe("failed");
    expect(events.ofType("mounts.closed")).toHaveLength(1);
  });

  it("still cancels the plugin's other jobs", async () => {
    const { core, pool, failTwice, list, job } = await setup();
    const plan = createPlan({
      id: "plan" as PlanId,
      title: "Copy",
      origin: { kind: "core" },
      operations: [COPY],
      conflictPolicy: "skip",
    });
    const id = "job-copy" as JobId;
    unwrap(await core.coordinator.submit(createPlanJob({ id, ownerId: OWNER_IDENTITY.id, plan, now: 0 })));
    await failTwice();
    expect(await answerOf(list())).toMatchObject(TIMED_OUT);
    expect(await job(id)).toMatchObject({ status: "cancelling" });
    expect(pool.workerFor(id)?.cancelReasons).toEqual(["user"]);
  });
});
