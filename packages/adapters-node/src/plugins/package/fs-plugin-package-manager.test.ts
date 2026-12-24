import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PluginPackageUpload } from "@fdash-app/application";
import { FakeClock, RecordingLogger } from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as renaming from "../../system/rename-with-retry.ts";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { type TestZipEntry, testZip } from "../../test-support/zip-writer.ts";
import { FsPluginDiscovery } from "../fs-plugin-discovery.ts";
import { FsPluginPackageManager } from "./fs-plugin-package-manager.ts";
import { PLUGIN_PACKAGE_LIMITS } from "./package-staging.ts";

vi.mock("../../system/rename-with-retry.ts", { spy: true });

const temps: TempDir[] = [];

afterEach(() => {
  for (const temp of temps.splice(0)) temp.remove();
});

function manifest(id: string, version: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id,
    name: `Plugin ${id}`,
    version,
    sdk: "^0.1.0",
    permissions: { fs: "read", network: ["api.example.org"] },
    ...extra,
  });
}

function pkg(entries: readonly TestZipEntry[]): PluginPackageUpload {
  const bytes = testZip(entries);
  return {
    fileName: "plugin.fdash-plugin",
    sizeBytes: bytes.length,
    data: (async function* () {
      yield new Uint8Array(bytes);
    })(),
  };
}

async function setup(limits = PLUGIN_PACKAGE_LIMITS) {
  const temp = createTempDir("plugin-packages");
  temps.push(temp);
  const config = temp.path;
  const builtinDir = join(config, "builtin");
  await mkdir(join(builtinDir, "checksum"), { recursive: true });
  const clock = new FakeClock(1_000);
  const logger = new RecordingLogger();
  const pluginsDir = join(config, "plugins");
  const options = {
    pluginsDir,
    builtinDir,
    dataDir: join(config, "plugin-data"),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
    clock,
    logger,
    limits,
  };
  const discovery = new FsPluginDiscovery({ builtinDir, installedDir: pluginsDir, logger });
  return { config, clock, manager: new FsPluginPackageManager(options), discovery };
}

const installed = async (discovery: FsPluginDiscovery) =>
  (await discovery.discover()).flatMap((found) =>
    found.kind === "valid" && found.source === "installed"
      ? [`${found.manifest.id}@${found.manifest.version}`]
      : [],
  );

describe("FsPluginPackageManager", () => {
  it("stages a package, confirms it into the pending area and installs it at the next start", async () => {
    const { manager, discovery, config } = await setup();
    const staged = unwrap(
      await manager.stageInstall(
        pkg([{ name: "movies/manifest.json", content: manifest("movies", "1.0.0") }]),
      ),
    );
    expect(staged).toMatchObject({
      pluginId: "movies",
      name: "Plugin movies",
      version: "1.0.0",
      permissions: { fs: "read", network: ["api.example.org"] },
      expiresAt: 1_000 + PLUGIN_PACKAGE_LIMITS.stagedTtlMs,
    });
    expect(staged.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(unwrap(await manager.listPending())).toEqual([]);
    const pending = unwrap(await manager.commit(staged.token));
    expect(pending).toMatchObject({ pluginId: "movies", change: { kind: "install", version: "1.0.0" } });
    expect(pending.manifest?.name).toBe("Plugin movies");
    expect(await installed(discovery)).toEqual([]);
    const applied = await manager.applyPending();
    expect(applied.map((change) => [change.pluginId, change.error])).toEqual([["movies", undefined]]);
    expect(await installed(discovery)).toEqual(["movies@1.0.0"]);
    expect(unwrap(await manager.listPending())).toEqual([]);
    expect((await readdir(join(config, "plugins"))).sort()).toEqual([".pending", "movies"]);
    expect(await readdir(join(config, "plugins", ".pending"))).toEqual([]);
  });

  // The second confirmation comes when the first has moved the package, which is held up until the
  // second has ended or is seen to wait for it.
  it("of two confirmations at once stages the package for one and finds nothing for the other", async () => {
    const { manager } = await setup();
    const { token } = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    const actual = await vi.importActual<typeof renaming>("../../system/rename-with-retry.ts");
    let second: ReturnType<typeof manager.commit> | undefined;
    vi.mocked(renaming.renameWithRetry).mockImplementationOnce(async (from, to) => {
      await actual.renameWithRetry(from, to);
      second = manager.commit(token);
      // Only a wrong order ends it before this limit; the right one is right without waiting.
      await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 100))]);
    });
    const first = await manager.commit(token);
    expect(first.ok).toBe(true);
    const other = await second;
    expect(other?.ok === false ? other.error.code : other).toBe("NOT_FOUND");
    expect(unwrap(await manager.listPending()).map((change) => change.pluginId)).toEqual(["movies"]);
  });

  it("upgrades an installed plugin, replacing its version folder", async () => {
    const { manager, discovery } = await setup();
    const first = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    unwrap(await manager.commit(first.token));
    await manager.applyPending();
    const second = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.2.0") }])),
    );
    expect(second.upgradeFrom).toBe("1.0.0");
    expect(unwrap(await manager.commit(second.token)).change).toEqual({ kind: "upgrade", version: "1.2.0" });
    await manager.applyPending();
    expect(await installed(discovery)).toEqual(["movies@1.2.0"]);
  });

  it("removes a plugin at the next start, with its data folder only when asked", async () => {
    const { manager, discovery, config } = await setup();
    for (const id of ["keep", "drop"]) {
      const staged = unwrap(
        await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest(id, "1.0.0") }])),
      );
      unwrap(await manager.commit(staged.token));
      await mkdir(join(config, "plugin-data", id), { recursive: true });
      await writeFile(join(config, "plugin-data", id, "settings.json"), "{}");
    }
    await manager.applyPending();
    unwrap(await manager.stageRemove("keep", { deleteData: false }));
    unwrap(await manager.stageRemove("drop", { deleteData: true }));
    expect(unwrap(await manager.listPending()).map((change) => [change.pluginId, change.deleteData])).toEqual(
      [
        ["drop", true],
        ["keep", false],
      ],
    );
    await manager.applyPending();
    expect(await installed(discovery)).toEqual([]);
    expect(await readdir(join(config, "plugin-data"))).toEqual(["keep"]);
  });

  it("refuses to stage the removal of an id that is not a plugin id (M5-23)", async () => {
    const { manager } = await setup();
    const staged = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("demo", "1.0.0") }])),
    );
    unwrap(await manager.commit(staged.token));
    await manager.applyPending();
    for (const id of ["demo/../demo", "../plugins/demo", ""]) {
      const refused = await manager.stageRemove(id, { deleteData: true });
      expect(refused.ok ? undefined : refused.error.code).toBe("NOT_FOUND");
    }
    expect(unwrap(await manager.listPending())).toEqual([]);
  });

  // A start that crashed after moving the package into place but before removing its pending
  // folder left a folder with neither marker; the next start finishes the cleanup (M5-14).
  it("removes a pending folder left without a package or removal marker at the next start", async () => {
    const { manager, discovery, config } = await setup();
    const staged = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("demo", "1.0.0") }])),
    );
    unwrap(await manager.commit(staged.token));
    await manager.applyPending();
    const leftover = join(config, "plugins", ".pending", "demo", "previous", "0.9.0");
    await mkdir(leftover, { recursive: true });
    await writeFile(join(leftover, "manifest.json"), "{}");
    expect(await manager.applyPending()).toEqual([]);
    expect(await readdir(join(config, "plugins", ".pending"))).toEqual([]);
    expect(await installed(discovery)).toEqual(["demo@1.0.0"]);
  });

  it("cancels a pending change and refuses built-in ids, unknown plugins and the installed version", async () => {
    const { manager } = await setup();
    const builtin = await manager.stageInstall(
      pkg([{ name: "manifest.json", content: manifest("checksum", "9.0.0") }]),
    );
    expect(builtin.ok ? undefined : builtin.error.code).toBe("CONFLICT");
    const removeBuiltin = await manager.stageRemove("checksum", { deleteData: false });
    expect(removeBuiltin.ok ? undefined : removeBuiltin.error.code).toBe("CONFLICT");
    const unknown = await manager.stageRemove("nothing", { deleteData: false });
    expect(unknown.ok ? undefined : unknown.error.code).toBe("NOT_FOUND");
    const staged = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    unwrap(await manager.commit(staged.token));
    unwrap(await manager.cancelPending("movies"));
    expect(unwrap(await manager.listPending())).toEqual([]);
    const again = await manager.cancelPending("movies");
    expect(again.ok ? undefined : again.error.code).toBe("NOT_FOUND");
    const reinstall = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    unwrap(await manager.commit(reinstall.token));
    await manager.applyPending();
    const same = await manager.stageInstall(
      pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }]),
    );
    expect(same.ok ? undefined : same.error.code).toBe("CONFLICT");
  });

  it("refuses invalid packages and leaves nothing staged", async () => {
    const { manager, config } = await setup();
    const cases: readonly (readonly TestZipEntry[])[] = [
      [{ name: "README.md", content: "no manifest" }],
      [{ name: "manifest.json", content: "{ not json" }],
      [{ name: "manifest.json", content: manifest("Bad Id", "1.0.0") }],
      [{ name: "manifest.json", content: manifest("movies", "1.0.0", { sdk: "^9.0.0" }) }],
      [{ name: "manifest.json", content: manifest("movies", "1.0.0", { entry: { server: "server.js" } }) }],
      [{ name: "../manifest.json", content: manifest("movies", "1.0.0") }],
    ];
    for (const entries of cases) {
      const result = await manager.stageInstall(pkg(entries));
      expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
    }
    expect(await readdir(join(config, "plugins", ".staging"))).toEqual([]);
  });

  it("refuses a package over the size limit while it arrives", async () => {
    const { manager } = await setup({ ...PLUGIN_PACKAGE_LIMITS, maxPackageBytes: 100 });
    const upload = pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }]);
    const { sizeBytes: _size, ...unknownSize } = upload;
    const result = await manager.stageInstall(unknownSize);
    expect(result.ok ? undefined : result.error.message).toMatch(/at most 100 bytes/);
  });

  it("forgets a staged package that expired or was never confirmed before a restart", async () => {
    const { manager, clock } = await setup();
    const staged = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    clock.advance(PLUGIN_PACKAGE_LIMITS.stagedTtlMs + 1);
    const late = await manager.commit(staged.token);
    expect(late.ok ? undefined : late.error.code).toBe("NOT_FOUND");
    const other = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("other", "1.0.0") }])),
    );
    await manager.applyPending();
    const gone = await manager.commit(other.token);
    expect(gone.ok ? undefined : gone.error.code).toBe("NOT_FOUND");
  });

  it("keeps a change that cannot be applied and reports it", async () => {
    const { manager, config } = await setup();
    const staged = unwrap(
      await manager.stageInstall(pkg([{ name: "manifest.json", content: manifest("movies", "1.0.0") }])),
    );
    unwrap(await manager.commit(staged.token));
    // A file where the plugin's folder must go makes the install fail.
    await mkdir(join(config, "plugins"), { recursive: true });
    await writeFile(join(config, "plugins", "movies"), "in the way");
    const [applied] = await manager.applyPending();
    expect(applied?.error?.code).toBe("IO_ERROR");
    expect(unwrap(await manager.listPending()).map((change) => change.pluginId)).toEqual(["movies"]);
    expect(await readFile(join(config, "plugins", "movies"), "utf8")).toBe("in the way");
  });
});
