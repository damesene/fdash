import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FakeJobScheduler } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginKvStore,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { InMemoryPluginPackageManager } from "../testing/plugin-package-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import {
  CancelPluginChange,
  ConfirmPluginInstall,
  RemovePlugin,
  StagePluginInstall,
} from "./plugin-packages.ts";
import { EnablePlugin, ListPlugins } from "./plugins.ts";

async function* bytes(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array([80, 75]);
}

const upload = (fileName: string) => ({ fileName, data: bytes() });

async function setup(options: { readonly state?: InMemoryPluginStateRepository } = {}) {
  const packages = new InMemoryPluginPackageManager();
  packages.builtin.add("checksum");
  packages.installed.set("tagger", "1.0.0");
  packages.packages.set(
    "movies.fdash-plugin",
    testPluginManifest("movies", { permissions: { fs: "read", network: ["api.example.org"] } }),
  );
  packages.packages.set("tagger-2.fdash-plugin", testPluginManifest("tagger", { version: "2.0.0" }));
  const events = new RecordingEventPublisher();
  const kv = new InMemoryPluginKvStore();
  const state = options.state ?? new InMemoryPluginStateRepository();
  const logger = new RecordingLogger();
  const discovery = new InMemoryPluginDiscovery([
    discovered(testPluginManifest("checksum")),
    discovered(testPluginManifest("tagger"), "installed"),
  ]);
  const manager = () =>
    new PluginManager({
      discovery,
      state,
      events,
      logger,
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
      packages,
      kv,
    });
  const plugins = manager();
  unwrap(await plugins.load());
  const jobs = new InMemoryJobRepository();
  const stopped: string[] = [];
  const deps = {
    plugins,
    packages,
    pluginHosts: { stop: async (id: string) => void stopped.push(id) },
    access: new FixedAccessPolicy("allow"),
    jobs,
    scheduler: new FakeJobScheduler(jobs),
  };
  return { deps, packages, events, kv, state, logger, manager, stopped };
}

describe("plugin installation in two steps (OQ-4)", () => {
  it("stages a package, shows what it asks for, and lists it as pending after the confirmation", async () => {
    const { deps, events } = await setup();
    const staged = unwrap(
      await new StagePluginInstall(deps).execute(OWNER_IDENTITY, upload("movies.fdash-plugin")),
    );
    expect(staged).toMatchObject({
      pluginId: "movies",
      version: "1.0.0",
      permissions: { fs: "read", network: ["api.example.org"] },
    });
    expect(staged.upgradeFrom).toBeUndefined();
    // Nothing is listed before the owner confirms.
    const before = unwrap(await new ListPlugins(deps).execute(OWNER_IDENTITY));
    expect(before.plugins.map((plugin) => plugin.id)).toEqual(["checksum", "tagger"]);
    const confirmed = unwrap(await new ConfirmPluginInstall(deps).execute(OWNER_IDENTITY, staged.token));
    expect(confirmed.effective).toBe("afterRestart");
    expect(confirmed.plugin).toMatchObject({
      id: "movies",
      status: "disabled",
      pending: { kind: "install", version: "1.0.0" },
      commands: [],
    });
    const after = unwrap(await new ListPlugins(deps).execute(OWNER_IDENTITY));
    expect(after.restartRequired).toBe(true);
    expect(events.ofType("plugins.changed").length).toBeGreaterThan(0);
    // A staged token is used once.
    const again = await new ConfirmPluginInstall(deps).execute(OWNER_IDENTITY, staged.token);
    expect(again.ok ? undefined : again.error.code).toBe("NOT_FOUND");
  });

  it("refuses to enable a plugin that is installed only at the next start", async () => {
    const { deps } = await setup();
    const staged = unwrap(
      await new StagePluginInstall(deps).execute(OWNER_IDENTITY, upload("movies.fdash-plugin")),
    );
    unwrap(await new ConfirmPluginInstall(deps).execute(OWNER_IDENTITY, staged.token));
    const enabled = await new EnablePlugin(deps).execute(OWNER_IDENTITY, "movies");
    expect(enabled.ok ? undefined : enabled.error.code).toBe("CONFLICT");
  });

  it("stages an upgrade of an installed plugin; the old version keeps running until the restart", async () => {
    const { deps } = await setup();
    const staged = unwrap(
      await new StagePluginInstall(deps).execute(OWNER_IDENTITY, upload("tagger-2.fdash-plugin")),
    );
    expect(staged.upgradeFrom).toBe("1.0.0");
    const confirmed = unwrap(await new ConfirmPluginInstall(deps).execute(OWNER_IDENTITY, staged.token));
    expect(confirmed.plugin).toMatchObject({
      id: "tagger",
      version: "1.0.0",
      status: "enabled",
      pending: { kind: "upgrade", version: "2.0.0" },
    });
  });

  it("stages a removal, cancels it, and refuses to remove a built-in plugin", async () => {
    const { deps } = await setup();
    const removed = unwrap(
      await new RemovePlugin(deps).execute(OWNER_IDENTITY, "tagger", { deleteData: false }),
    );
    expect(removed.plugin.pending).toEqual({ kind: "remove" });
    expect(removed.plugin.status).toBe("enabled");
    unwrap(await new CancelPluginChange(deps).execute(OWNER_IDENTITY, "tagger"));
    const listed = unwrap(await new ListPlugins(deps).execute(OWNER_IDENTITY));
    expect(listed.restartRequired).toBe(false);
    const builtin = await new RemovePlugin(deps).execute(OWNER_IDENTITY, "checksum", { deleteData: true });
    expect(builtin.ok ? undefined : builtin.error.code).toBe("CONFLICT");
    const nothing = await new CancelPluginChange(deps).execute(OWNER_IDENTITY, "tagger");
    expect(nothing.ok ? undefined : nothing.error.code).toBe("NOT_FOUND");
  });

  it("is UNSUPPORTED without a package manager", async () => {
    const { deps } = await setup();
    const { packages: _packages, ...without } = deps;
    const staged = await new StagePluginInstall(without).execute(
      OWNER_IDENTITY,
      upload("movies.fdash-plugin"),
    );
    expect(staged.ok ? undefined : staged.error.code).toBe("UNSUPPORTED");
  });
});

describe("pending changes at the next start (brief 8.4)", () => {
  it("applies them when the manager loads, deleting the data of a removal that asks for it", async () => {
    const state = new InMemoryPluginStateRepository([
      { id: "tagger", enabled: false, disabledBy: "owner", crashCount: 0, installedVersion: "1.0.0" },
    ]);
    const { deps, packages, kv, manager } = await setup({ state });
    unwrap(await kv.set("tagger", { kind: "global" }, "seen", 1));
    unwrap(await kv.set("other", { kind: "global" }, "seen", 1));
    unwrap(await new RemovePlugin(deps).execute(OWNER_IDENTITY, "tagger", { deleteData: true }));
    unwrap(await manager().load());
    expect(packages.installed.has("tagger")).toBe(false);
    expect(unwrap(await kv.list("tagger", { kind: "global" }))).toEqual([]);
    expect(unwrap(await kv.list("other", { kind: "global" }))).toEqual(["seen"]);
    expect(state.records).toEqual([]);
  });

  it("keeps a change that fails, shows its error on the plugin and still starts", async () => {
    const { deps, packages, manager, logger } = await setup();
    const staged = unwrap(
      await new StagePluginInstall(deps).execute(OWNER_IDENTITY, upload("movies.fdash-plugin")),
    );
    unwrap(await new ConfirmPluginInstall(deps).execute(OWNER_IDENTITY, staged.token));
    packages.failing.add("movies");
    const restarted = manager();
    unwrap(await restarted.load());
    const movies = unwrap(await restarted.get("movies"));
    expect(movies.pending).toEqual({ kind: "install", version: "1.0.0" });
    expect(movies.pendingError?.code).toBe("IO_ERROR");
    expect(restarted.hasPendingChanges()).toBe(true);
    expect(logger.records.some((record) => record.message === "A pending plugin change failed")).toBe(true);
  });
});
