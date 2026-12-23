import { domainError, err, OWNER_IDENTITY, ok, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import {
  discovered,
  FakePluginHostPool,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { DEFAULT_CRASH_POLICY } from "./crash-policy.ts";
import { incompatibility } from "./plugin-compatibility.ts";
import { PluginHostCoordinator } from "./plugin-host-coordinator.ts";
import { PluginManager } from "./plugin-manager.ts";

const offer = { sdkVersions: ["0.1.0"], capabilities: ["commands"] };
const IDLE_MS = 5 * 60_000;
const PING = {
  method: "commands.invoke",
  commandId: "echo.ping",
  context: { selection: [], layout: "dual", pointer: "fine" },
} as const;

async function setup(options: { readonly recycleAboveBytes?: number } = {}) {
  const clock = new FakeClock(0);
  const pool = new FakePluginHostPool();
  const state = new InMemoryPluginStateRepository();
  const logger = new RecordingLogger();
  const manager = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered(testPluginManifest("echo")),
      discovered(testPluginManifest("other")),
    ]),
    state,
    events: new RecordingEventPublisher(),
    logger,
    offer,
  });
  unwrap(await manager.load());
  const coordinator = new PluginHostCoordinator({
    pool,
    plugins: manager,
    clock,
    logger,
    offer,
    limits: {
      callTimeoutMs: 5_000,
      renderTimeoutMs: 15_000,
      idleMs: IDLE_MS,
      crashPolicy: DEFAULT_CRASH_POLICY,
      ...options,
    },
  });
  const call = (pluginId = "echo") => coordinator.call(pluginId, PING, OWNER_IDENTITY);
  return { clock, pool, state, manager, coordinator, call, logger };
}

/** Lets the coordinator's event handling (which stores state) finish. */
const settle = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};

describe("plugin host coordinator", () => {
  it("activates a plugin on its first call: handshake, then the plugin's activate, then the call", async () => {
    const { pool, call, coordinator } = await setup();
    pool.behaviour = (request) => ok({ type: "showMessage", level: "info", text: request.call.method });
    expect(coordinator.isActive("echo")).toBe(false);
    expect(unwrap(await call())).toEqual({ type: "showMessage", level: "info", text: "commands.invoke" });
    expect(pool.activated).toEqual(["echo"]);
    expect(pool.calls.map((request) => request.call.method)).toEqual([
      "lifecycle.activate",
      "commands.invoke",
    ]);
    expect(pool.calls[0]?.call).toEqual({ method: "lifecycle.activate", event: "onCommand:echo.ping" });
    expect(pool.calls[1]).toMatchObject({
      caller: { userId: "owner", displayName: "Owner" },
      timeoutMs: 5_000,
    });
    expect(coordinator.isActive("echo")).toBe(true);
  });

  it("starts a host once for concurrent first calls", async () => {
    const { pool, call } = await setup();
    await Promise.all([call(), call(), call()]);
    expect(pool.activated).toEqual(["echo"]);
    expect(pool.calls.filter((request) => request.call.method === "lifecycle.activate")).toHaveLength(1);
  });

  it("fails a plugin whose handshake needs a capability this fdash lacks, without counting a crash", async () => {
    const { pool, manager, call } = await setup();
    pool.hello.set("echo", ok({ sdkVersion: "0.1.0", requires: ["vfs.provider"], uses: [] }));
    const refused = await call();
    expect(refused.ok ? undefined : refused.error.details).toMatchObject({ reason: "handshake" });
    expect(unwrap(await manager.get("echo"))).toMatchObject({
      status: "failed",
      reason: "Requires capabilities this fdash does not offer: vfs.provider",
    });
    expect(pool.released).toEqual(["echo"]);
    expect(pool.isRunning("echo")).toBe(false);
  });

  it("refuses calls to a plugin that is not enabled", async () => {
    const { pool, manager, call } = await setup();
    unwrap(await manager.disable("echo"));
    const refused = await call();
    expect(refused.ok ? undefined : refused.error.code).toBe("PLUGIN_ERROR");
    expect(pool.activated).toEqual([]);
  });

  it("stops hosts without calls for the idle time, and starts them again on the next call", async () => {
    const { clock, pool, call, coordinator } = await setup();
    await call();
    await call("other");
    clock.advance(IDLE_MS - 1);
    await call("other");
    clock.advance(1);
    await coordinator.sweepIdle();
    expect(pool.released).toEqual(["echo"]);
    expect(coordinator.isActive("other")).toBe(true);
    await call();
    expect(pool.activated).toEqual(["echo", "other", "echo"]);
  });

  it("restarts a crashed host only after the backoff, and fails calls meanwhile", async () => {
    const { clock, pool, call } = await setup();
    await call();
    pool.crash("echo");
    await settle();
    const waiting = await call();
    expect(waiting.ok ? undefined : waiting.error.details).toMatchObject({
      reason: "restarting",
      retryAfterMs: 1_000,
    });
    clock.advance(1_000);
    expect((await call()).ok).toBe(true);
    expect(pool.activated).toEqual(["echo", "echo"]);
  });

  it("disables a plugin after three failures within ten minutes", async () => {
    const { clock, pool, manager, state, call } = await setup();
    for (const wait of [1_000, 5_000]) {
      await call();
      pool.crash("echo");
      await settle();
      clock.advance(wait);
    }
    await call();
    pool.crash("echo", "protocolError");
    await settle();
    const disabled = unwrap(await manager.get("echo"));
    expect(disabled.status).toBe("autoDisabled");
    expect(disabled.reason).toContain("3 failures within 10 minutes");
    expect(state.records[0]).toMatchObject({ id: "echo", disabledBy: "crashes", crashCount: 3 });
    expect((await call()).ok).toBe(false);
    unwrap(await manager.enable("echo"));
    expect((await call()).ok).toBe(true);
  });

  it("kills a host whose call hung until the timeout and counts it as a failure", async () => {
    const { pool, call, coordinator } = await setup();
    pool.behaviour = (request) => (request.call.method === "commands.invoke" ? "timeout" : ok(undefined));
    const timedOut = await call();
    expect(timedOut.ok ? undefined : timedOut.error.details).toMatchObject({ reason: "timeout" });
    expect(pool.killed).toEqual(["echo"]);
    expect(coordinator.isActive("echo")).toBe(false);
    const waiting = await call();
    expect(waiting.ok ? undefined : waiting.error.details).toMatchObject({ reason: "restarting" });
  });

  it("counts concurrent calls that time out on one hung host as one failure (M5-4)", async () => {
    const { pool, manager, call } = await setup();
    pool.behaviour = (request) => (request.call.method === "commands.invoke" ? "timeout" : ok(undefined));
    const results = await Promise.all([call(), call(), call()]);
    expect(results.map((result) => (result.ok ? undefined : result.error.details?.reason))).toEqual([
      "timeout",
      "timeout",
      "timeout",
    ]);
    expect(pool.killed).toEqual(["echo"]);
    expect(unwrap(await manager.get("echo")).status).toBe("enabled");
    const waiting = await call();
    expect(waiting.ok ? undefined : waiting.error.details).toMatchObject({
      reason: "restarting",
      retryAfterMs: 1_000,
    });
  });

  it("leaves a later activation alone when an earlier one stopped during it fails (M5-9)", async () => {
    const { clock, pool, call, coordinator } = await setup();
    pool.deferActivations = true;
    const first = call();
    await settle();
    await coordinator.stop("echo");
    const second = call();
    await settle();
    pool.finishActivation(0, err(domainError("PLUGIN_ERROR", "load failed", { reason: "loadFailed" })));
    expect((await first).ok).toBe(false);
    pool.finishActivation(1);
    expect((await second).ok).toBe(true);
    expect(coordinator.isActive("echo")).toBe(true);
    // No failure was counted, and the running host is still the coordinator's to stop when idle.
    expect((await call()).ok).toBe(true);
    clock.advance(IDLE_MS);
    await coordinator.sweepIdle();
    expect(pool.isRunning("echo")).toBe(false);
  });

  it("releases the host of an activation stopped while it started, without counting a failure", async () => {
    const { pool, call, coordinator } = await setup();
    pool.deferActivations = true;
    const first = call();
    await settle();
    await coordinator.stop("echo");
    pool.finishActivation(0);
    expect(await first).toMatchObject({ ok: false, error: { details: { reason: "stopped" } } });
    expect(pool.isRunning("echo")).toBe(false);
    expect(coordinator.isActive("echo")).toBe(false);
    pool.deferActivations = false;
    expect((await call()).ok).toBe(true);
  });

  it("recycles a host without counting a failure, so the next call starts a fresh one (ADR-0034)", async () => {
    const { pool, call, coordinator, manager } = await setup();
    await call();
    await coordinator.recycle("echo");
    expect(pool.killed).toEqual(["echo"]);
    expect(coordinator.isActive("echo")).toBe(false);
    expect((await call()).ok).toBe(true);
    expect(pool.activated).toEqual(["echo", "echo"]);
    expect(unwrap(await manager.get("echo")).status).toBe("enabled");
  });

  it("gives a render its own, longer timeout", async () => {
    const { pool, coordinator, call } = await setup();
    await call();
    const source = { id: 0x8000_0000, source: { read: async () => ok(new Uint8Array()) } } as never;
    await coordinator.call(
      "echo",
      {
        method: "renditions.render",
        renditionId: "r",
        source,
        sourceName: "a.png" as never,
        sourceSize: 1,
        maxEdge: 128,
        formats: ["webp"],
      },
      OWNER_IDENTITY,
    );
    expect(pool.calls.map((request) => [request.call.method, request.timeoutMs]).slice(-2)).toEqual([
      ["commands.invoke", 5_000],
      ["renditions.render", 15_000],
    ]);
  });

  it("does not count a host it stopped itself as a crash", async () => {
    const { pool, call, coordinator } = await setup();
    await call();
    await coordinator.stop("echo");
    expect(pool.released).toEqual(["echo"]);
    expect((await call()).ok).toBe(true);
  });

  it("counts a failed activation once and backs off", async () => {
    const { pool, call } = await setup();
    pool.hello.set("echo", err(domainError("PLUGIN_ERROR", "load failed", { reason: "loadFailed" })));
    expect((await call()).ok).toBe(false);
    const waiting = await call();
    expect(waiting.ok ? undefined : waiting.error.details).toMatchObject({
      reason: "restarting",
      retryAfterMs: 1_000,
    });
  });

  it("kills a host whose plugin activate fails", async () => {
    const { pool, call, coordinator } = await setup();
    pool.behaviour = (request) =>
      request.call.method === "lifecycle.activate"
        ? err(domainError("PLUGIN_ERROR", "activate threw"))
        : ok(undefined);
    expect((await call()).ok).toBe(false);
    expect(pool.killed).toEqual(["echo"]);
    expect(coordinator.isActive("echo")).toBe(false);
  });

  it("stops every host at shutdown", async () => {
    const { pool, call, coordinator } = await setup();
    await call();
    await call("other");
    await coordinator.stopAll();
    expect(pool.isRunning("echo") || pool.isRunning("other")).toBe(false);
    expect(coordinator.isActive("echo")).toBe(false);
  });
});

describe("memory recycling (ADR-0034 follow-up d)", () => {
  const MB = 2 ** 20;
  const messages = (logger: RecordingLogger, level: string) =>
    logger.records.filter((record) => record.level === level).map((record) => record.message);

  it("starts a host above the limit afresh after its call, without counting a failure", async () => {
    const { pool, call, coordinator, manager, logger } = await setup({ recycleAboveBytes: 600 * MB });
    pool.memory.set("echo", 700 * MB);
    expect((await call()).ok).toBe(true);
    await settle();
    expect(pool.released).toEqual(["echo"]);
    expect(coordinator.isActive("echo")).toBe(false);
    expect(logger.records).toContainEqual({
      level: "warn",
      message: "Plugin host above its memory limit; starting it afresh",
      fields: { pluginId: "echo", residentMegabytes: 700, limitMegabytes: 600 },
    });
    // The next call starts a fresh host at once: no backoff, the plugin stays enabled.
    expect((await call()).ok).toBe(true);
    expect(pool.activated).toEqual(["echo", "echo"]);
    expect(unwrap(await manager.get("echo")).status).toBe("enabled");
  });

  it("keeps a host below the limit, without a reading or without a limit", async () => {
    for (const [limit, reading] of [
      [600 * MB, 500 * MB],
      [600 * MB, undefined],
      [undefined, 900 * MB],
    ] as const) {
      const { pool, call, coordinator } = await setup(
        limit === undefined ? {} : { recycleAboveBytes: limit },
      );
      if (reading !== undefined) pool.memory.set("echo", reading);
      await call();
      await settle();
      expect(pool.released).toEqual([]);
      expect(coordinator.isActive("echo")).toBe(true);
    }
  });

  it("waits until no work of the host runs any more, never recycling it mid-call", async () => {
    const { pool, call, coordinator } = await setup({ recycleAboveBytes: 600 * MB });
    await call();
    const release = coordinator.lease("echo");
    pool.memory.set("echo", 700 * MB);
    await call();
    await settle();
    expect(pool.released).toEqual([]);
    expect(coordinator.isActive("echo")).toBe(true);
    release();
    await settle();
    expect(pool.released).toEqual(["echo"]);
  });

  it("reports a host that keeps exceeding its limit once per streak", async () => {
    const { pool, call, clock, logger } = await setup({ recycleAboveBytes: 600 * MB });
    pool.memory.set("echo", 700 * MB);
    for (let round = 0; round < 5; round += 1) {
      await call();
      await settle();
      clock.advance(1_000);
    }
    expect(pool.released).toHaveLength(5);
    expect(messages(logger, "error")).toEqual(["Plugin host keeps exceeding its memory limit"]);
    expect(logger.records.find((record) => record.level === "error")?.fields).toEqual({
      pluginId: "echo",
      recycles: 3,
      limitMegabytes: 600,
    });
    await call();
    await settle();
    expect(messages(logger, "error")).toHaveLength(2);
  });
});

describe("handshake compatibility (ADR-0020)", () => {
  it("accepts the same SDK line and refuses another one", () => {
    const answer = (sdkVersion: string) => ({ sdkVersion, requires: [], uses: [] });
    expect(incompatibility(answer("0.1.7"), offer)).toBeUndefined();
    expect(incompatibility(answer("0.2.0"), offer)).toBe(
      "Built against SDK 0.2.0; this fdash implements 0.1.0",
    );
    expect(incompatibility(answer("1.3.0"), { ...offer, sdkVersions: ["1.0.0"] })).toBeUndefined();
    expect(incompatibility(answer("garbage"), offer)).toContain("Built against SDK garbage");
  });
});
