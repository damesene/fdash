import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { type JobId, OWNER_IDENTITY, unwrap, type VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeArchivePlugin } from "../test-support/archive-plugin-fixture.ts";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

const archive = (entries: Record<string, string>) => JSON.stringify(entries);

/**
 * VFS mounts and plugin operations in real processes (brief 8.1, ADR-0013): browsing runs in the
 * plugin host, copying out of a mount and plugin operations run in a job whose plugin code runs
 * in a sandbox. A provider that crashes or hangs fails its own request only. With the fake archive
 * plugin this is the contract test of brief 8.12: browse, copy out, pack and unpack.
 */
describe("plugin mounts in real processes", { timeout: 30_000 }, () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;

  beforeEach(() => {
    dir = createTempDir("plugin-mounts");
    mkdirSync(join(dir.path, "media", "out"), { recursive: true });
    writeFileSync(join(dir.path, "media", "a.arc"), archive({ "x.txt": "inside x", "y.txt": "why" }));
    writeFileSync(join(dir.path, "media", "crash.arc"), archive({ __crash: "" }));
    writeFileSync(join(dir.path, "media", "hang.arc"), archive({ __hang: "" }));
    writeFileSync(join(dir.path, "media", "plain.txt"), "plain");
    writeArchivePlugin(join(dir.path, "builtin"));
  });

  afterEach(async () => {
    await isolated?.core.mounts.dispose();
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: join(dir.path, "builtin"),
      pluginCallTimeoutMs: 1_500,
    });
    return isolated.core;
  }

  async function names(core: Core, folder: VfsPath) {
    const listing = await core.useCases.listDirectory.execute(OWNER_IDENTITY, folder, { showHidden: false });
    return listing.ok ? listing.value.entries.map((entry) => entry.name).sort() : listing.error.code;
  }

  async function runPlan(core: Core, request: Parameters<Core["useCases"]["preparePlan"]["execute"]>[1]) {
    const stored = unwrap(await core.useCases.preparePlan.execute(OWNER_IDENTITY, request));
    const id: JobId = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id)).job.id;
    return untilStatus(core, id, ["succeeded", "failed"]);
  }

  async function opens(core: Core, name: string): Promise<boolean> {
    const root = await core.useCases.openMount.execute(OWNER_IDENTITY, p(`/media/${name}`));
    return root.ok && (await names(core, root.value.path)).length === 2;
  }

  it("opens an archive with Enter's provider and browses it in the plugin host", async () => {
    const core = await start();
    const root = unwrap(await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/a.arc")));
    expect(root.label).toBe("a.arc");
    expect(await names(core, root.path)).toEqual(["x.txt", "y.txt"]);
    const refused = await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/plain.txt"));
    expect(refused.ok ? "" : refused.error.code).toBe("UNSUPPORTED");
  });

  it("disabling the plugin closes its mounts; enabling it opens them again", async () => {
    const core = await start();
    const root = unwrap(await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/a.arc")));
    expect(await names(core, root.path)).toEqual(["x.txt", "y.txt"]);
    unwrap(await core.useCases.disablePlugin.execute(OWNER_IDENTITY, "jsonarc"));
    // Already closed by the disable: nothing of the plugin's is left open.
    expect(await core.mounts.closeMountsOf("jsonarc")).toEqual([]);
    expect(await names(core, root.path)).toBe("NOT_FOUND");
    unwrap(await core.useCases.enablePlugin.execute(OWNER_IDENTITY, "jsonarc"));
    expect(await names(core, root.path)).toEqual(["x.txt", "y.txt"]);
  });

  it("copies a file out of a mount in a job whose provider runs in a sandbox", async () => {
    const core = await start();
    const root = unwrap(await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/a.arc")));
    const done = await runPlan(core, {
      kind: "copy",
      sources: [root.path.child("x.txt" as never)],
      targetDir: p("/media/out"),
      conflictPolicy: "ask",
    });
    expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "x.txt"), "utf8")).toBe("inside x");
  });

  it("runs a plugin operation in a job: its files land in the output through partial files", async () => {
    const core = await start();
    writeFileSync(join(dir.path, "media", "out", "x.txt"), "old");
    const outcome = unwrap(
      await core.useCases.invokePluginCommand.execute(OWNER_IDENTITY, "jsonarc", "jsonarc.unpack", {
        selection: [p("/media/a.arc")],
        cwd: p("/media/out"),
        layout: "dual",
        pointer: "fine",
      }),
    );
    if (outcome.type !== "plan") throw new Error(`expected a plan, got ${outcome.type}`);
    const id = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, outcome.plan.plan.id)).job.id;
    const done = await untilStatus(core, id, ["succeeded", "failed"]);
    expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
    expect(readdirSync(join(dir.path, "media", "out")).sort()).toEqual(["x.txt", "y.txt"]);
    expect(readFileSync(join(dir.path, "media", "out", "x.txt"), "utf8")).toBe("inside x");
  });

  it("packs files with a plugin operation into a new archive that then opens as a mount", async () => {
    const core = await start();
    writeFileSync(join(dir.path, "media", "out", "one.txt"), "first");
    writeFileSync(join(dir.path, "media", "out", "two.txt"), "second");
    const outcome = unwrap(
      await core.useCases.invokePluginCommand.execute(OWNER_IDENTITY, "jsonarc", "jsonarc.pack", {
        selection: [p("/media/out/one.txt"), p("/media/out/two.txt")],
        cwd: p("/media/out"),
        layout: "dual",
        pointer: "fine",
      }),
    );
    if (outcome.type !== "plan") throw new Error(`expected a plan, got ${outcome.type}`);
    const id = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, outcome.plan.plan.id)).job.id;
    const done = await untilStatus(core, id, ["succeeded", "failed"]);
    expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
    expect(readdirSync(join(dir.path, "media", "out")).sort()).toEqual(["one.txt", "packed.arc", "two.txt"]);
    const root = unwrap(await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/out/packed.arc")));
    expect(await names(core, root.path)).toEqual(["one.txt", "two.txt"]);
    const copied = await runPlan(core, {
      kind: "copy",
      sources: [root.path.child("two.txt" as never)],
      targetDir: p("/media"),
      conflictPolicy: "ask",
    });
    expect(copied.job.status, JSON.stringify(copied.job.error)).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "two.txt"), "utf8")).toBe("second");
  });

  it("a provider that crashes or hangs fails its own mount; browsing and jobs go on", async () => {
    const core = await start();
    const started = Date.now();
    const hung = await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/hang.arc"));
    expect(hung.ok ? "" : hung.error.code).toBe("PLUGIN_ERROR");
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(await names(core, p("/media"))).toEqual(["a.arc", "crash.arc", "hang.arc", "out", "plain.txt"]);
    await expect.poll(() => opens(core, "a.arc"), { timeout: 10_000, interval: 200 }).toBe(true);
    const crashed = await core.useCases.openMount.execute(OWNER_IDENTITY, p("/media/crash.arc"));
    expect(crashed.ok ? "" : crashed.error.code).toBe("PLUGIN_ERROR");
    expect(await names(core, p("/media/out"))).toEqual([]);
    // The plugin host restarts after the crash; the good archive opens again.
    await expect.poll(() => opens(core, "a.arc"), { timeout: 10_000, interval: 200 }).toBe(true);
    const copy = await runPlan(core, {
      kind: "copy",
      sources: [p("/media/plain.txt")],
      targetDir: p("/media/out"),
      conflictPolicy: "ask",
    });
    expect(copy.job.status).toBe("succeeded");
  });
});
