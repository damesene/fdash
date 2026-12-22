import { domainError, err, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { PluginManager } from "./plugin-manager.ts";

const zip = testPluginManifest("acme-zip", {
  contributes: {
    ...testPluginManifest("x").contributes,
    vfsProviders: [{ id: "zip", label: "Zip", extensions: [".zip"], signatures: [] }],
    operations: [{ id: "pack", title: "Pack", output: "file" }],
  },
});

async function setup(options: { state?: InMemoryPluginStateRepository } = {}) {
  const state = options.state ?? new InMemoryPluginStateRepository();
  const events = new RecordingEventPublisher();
  const manager = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered(zip),
      discovered(testPluginManifest("viewer", { entry: { runtime: "js" } }), "installed"),
      discovered(testPluginManifest("future", { sdk: "^1.0.0" })),
    ]),
    state,
    events,
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await manager.load());
  return { manager, state, events };
}

describe("plugin manager", () => {
  it("lists every package with its status after loading", async () => {
    const { manager } = await setup();
    const listed = unwrap(await manager.list());
    expect(listed.map((plugin) => [plugin.id, plugin.status])).toEqual([
      ["acme-zip", "enabled"],
      ["viewer", "enabled"],
      ["future", "failed"],
    ]);
    expect(unwrap(await manager.get("viewer")).source).toBe("installed");
    expect((await manager.get("nope")).ok).toBe(false);
  });

  it("lists a plugin's VFS providers with their full ids and extensions (m6-plan item 17)", async () => {
    const { manager } = await setup();
    expect(unwrap(await manager.get("acme-zip")).vfsProviders).toEqual([
      { id: "acme-zip.zip", label: "Zip", extensions: [".zip"] },
    ]);
    expect(unwrap(await manager.get("viewer")).vfsProviders).toEqual([]);
  });

  it("disables and enables without a restart, stores the choice and announces it", async () => {
    const { manager, state, events } = await setup();
    expect(unwrap(await manager.disable("acme-zip"))).toMatchObject({ status: "disabled" });
    expect(state.records).toEqual([{ id: "acme-zip", enabled: false, disabledBy: "owner", crashCount: 0 }]);
    expect(unwrap(await manager.vfsProviders())).toEqual([]);
    expect(unwrap(await manager.enable("acme-zip")).status).toBe("enabled");
    expect(state.records).toEqual([{ id: "acme-zip", enabled: true, crashCount: 0 }]);
    expect(unwrap(await manager.vfsProviders()).map((provider) => provider.providerId)).toEqual([
      "acme-zip.zip",
    ]);
    expect(events.ofType("plugins.changed")).toHaveLength(2);
  });

  it("changes nothing and announces nothing when the status stays", async () => {
    const { manager, state, events } = await setup();
    expect(unwrap(await manager.enable("acme-zip")).status).toBe("enabled");
    expect(state.records).toEqual([]);
    expect(events.events).toEqual([]);
  });

  it("refuses to enable a failed plugin", async () => {
    const { manager } = await setup();
    const refused = await manager.enable("future");
    expect(refused.ok ? undefined : refused.error.code).toBe("CONFLICT");
  });

  it("stores automatic disabling with its reason, and remembers the installed version", async () => {
    const { manager, state } = await setup();
    unwrap(await manager.autoDisable("viewer", "3 crashes", 3));
    expect(state.records).toEqual([
      {
        id: "viewer",
        enabled: false,
        disabledBy: "crashes",
        reason: "3 crashes",
        crashCount: 3,
        installedVersion: "1.0.0",
      },
    ]);
  });

  it("reads stored choices at the next start", async () => {
    const first = await setup();
    unwrap(await first.manager.disable("acme-zip"));
    const second = await setup({ state: first.state });
    expect(unwrap(await second.manager.get("acme-zip")).status).toBe("disabled");
  });

  it("marks a plugin failed without storing it", async () => {
    const { manager, state, events } = await setup();
    unwrap(await manager.fail("acme-zip", "missing capability"));
    expect(unwrap(await manager.get("acme-zip"))).toMatchObject({
      status: "failed",
      reason: "missing capability",
    });
    expect(state.records).toEqual([]);
    expect(events.ofType("plugins.changed")).toHaveLength(1);
  });

  it("runs changes one after another, so concurrent requests never lose a revision", async () => {
    const { manager, state } = await setup();
    await Promise.all([manager.disable("acme-zip"), manager.disable("viewer"), manager.enable("acme-zip")]);
    expect(state.records.map((record) => [record.id, record.enabled])).toEqual([
      ["acme-zip", true],
      ["viewer", false],
    ]);
  });

  it("keeps the old status when storing fails", async () => {
    const state = new InMemoryPluginStateRepository();
    const { manager } = await setup({ state });
    state.replace = async () => err(domainError("IO_ERROR", "disk full"));
    expect((await manager.disable("acme-zip")).ok).toBe(false);
    expect(unwrap(await manager.get("acme-zip")).status).toBe("enabled");
  });

  it("describes how to run an enabled plugin's code, and refuses others", async () => {
    const { manager } = await setup();
    expect(unwrap(manager.hostSpec("acme-zip"))).toEqual({
      pluginId: "acme-zip",
      version: "1.0.0",
      location: "/plugins/acme-zip",
      serverEntry: "server.js",
      runtime: "js",
    });
    const noCode = manager.hostSpec("viewer");
    expect(noCode.ok ? undefined : noCode.error.code).toBe("UNSUPPORTED");
    const failed = manager.hostSpec("future");
    expect(failed.ok ? undefined : failed.error.details).toMatchObject({ status: "failed" });
    expect(unwrap(await manager.operations()).map((operation) => operation.operationId)).toEqual(["pack"]);
  });

  it("stops startup when the stored state cannot be read", async () => {
    const state = new InMemoryPluginStateRepository();
    state.load = async () => err(domainError("IO_ERROR", "Stored plugin state is unreadable"));
    const manager = new PluginManager({
      discovery: new InMemoryPluginDiscovery(),
      state,
      events: new RecordingEventPublisher(),
      logger: new RecordingLogger(),
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
    });
    expect((await manager.load()).ok).toBe(false);
  });
});
