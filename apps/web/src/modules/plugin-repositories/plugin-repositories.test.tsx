// @vitest-environment happy-dom
import type { PluginDto, PluginRepositoryDto, RestartStateDto, StagedPluginDto } from "@fdash-app/contracts";
import type { CoreClient, CoreClientError } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createFormatters } from "../../features/panel/format.ts";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { createI18n } from "../../i18n/i18n.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { showSettings } from "../../test-support/settings-window.tsx";
import { PluginRepositoriesRuntime } from "./plugin-repositories-runtime.ts";

afterEach(cleanup);

const idle: RestartStateDto = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s1" };
const installedClock: PluginDto = {
  ...{ id: "clock", name: "Clock", version: "1.0.0", source: "installed", status: "enabled", commands: [] },
  ...{ permissions: { fs: "none", network: ["time.example.org"] }, repository: "main" },
};
const unread: PluginRepositoryDto = {
  ...{ id: "main", name: "https://example.org/index.json", url: "https://example.org/index.json" },
  ...{ standard: true, plugins: [], skipped: [] },
};
const read: PluginRepositoryDto = {
  ...unread,
  name: "Test plugins",
  readAt: Date.UTC(2026, 11, 25, 12),
  plugins: [
    {
      id: "clock",
      name: "Clock",
      description: "Shows the time",
      offered: "1.1.0",
      versions: [
        { version: "2.0.0-beta.1", prerelease: true, size: 2048 },
        { version: "1.1.0", prerelease: false, size: 2048, notes: "https://example.org/notes" },
        { version: "1.0.0", prerelease: false, withdrawn: "It stopped at noon." },
        {
          ...{ version: "0.9.0", prerelease: false, size: 2048 },
          misfit: { kind: "api", needs: "^0.1.0", has: ["0.6.0"] },
        },
      ],
    },
    { id: "alarm", name: "Alarm", offered: "1.0.0", versions: [] },
  ],
};
const withUpdate: PluginRepositoryDto = {
  ...read,
  plugins: read.plugins.map((plugin) => (plugin.id === "clock" ? { ...plugin, update: "1.1.0" } : plugin)),
};
const staged: StagedPluginDto = {
  token: "staged-token-0001",
  plugin: {
    ...{ id: "clock", name: "Clock", version: "1.1.0" },
    permissions: { fs: "read", network: ["time.example.org", "zones.example.org"] },
  },
  expiresAt: 0,
};

interface Core {
  readonly plugins?: readonly PluginDto[];
  /** What the core knows before it is asked to read the repository. */
  readonly known?: PluginRepositoryDto;
  /** What reading the repository leads to. */
  readonly afterRead?: PluginRepositoryDto;
  readonly download?: StagedPluginDto | CoreClientError | Promise<StagedPluginDto>;
  /** What the owner uploads. */
  readonly upload?: Promise<StagedPluginDto>;
}

/** The plugins page of the settings with the module, on a core that answers this and records what it is asked to do. */
function show(core: Core) {
  const { calls, open } = app(core);
  open();
  return calls;
}

/** The app, in which `open` opens the plugins page of the settings. */
function app({ plugins = [], known = unread, afterRead = read, download = staged, upload }: Core) {
  const calls: string[] = [];
  let current = known;
  const client: Partial<CoreClient> = {
    listPlugins: async () => ({ ok: true, value: { plugins: [...plugins], restartRequired: false } }),
    getRestartState: async () => ({ ok: true, value: idle }),
    listPluginRepositories: async () => ({ ok: true, value: { repositories: [current] } }),
    refreshPluginRepository: async ({ params: { id }, body: { when } }) => {
      calls.push(`read ${id} ${when}`);
      current = afterRead;
      return { ok: true, value: afterRead };
    },
    downloadPlugin: async ({ params: { id }, body }) => {
      calls.push(`download ${id} ${body.pluginId} ${body.version}`);
      const answer = await download;
      return "token" in answer ? { ok: true, value: answer } : { ok: false, error: answer };
    },
    installPlugin: async () => ({ ok: true, value: (await upload) ?? staged }),
    confirmPluginInstall: async ({ params: { token }, query }) => {
      calls.push(`confirm ${token} keepData=${query?.keepData ?? "no"}`);
      return { ok: true, value: { plugin: installedClock, effective: "afterRestart" } };
    },
  };
  const { t } = createI18n();
  const module = new PluginRepositoriesRuntime(testModuleHost(new WorkspaceStore(), { client, t }));
  const open = () =>
    showSettings(client, {
      pickFiles: async () => (upload === undefined ? [] : [new File([], "a.fdplug")]),
      formats: createFormatters({ sizeFormat: "binary", dateFormat: "iso" }),
      modules: {
        pluginsTabs: (page) => [module.pluginsTab(page)],
        pluginsSubtitles: module.pluginsSubtitle,
        pluginsHeadings: module.pluginsHeading,
        pluginsWatches: module.pluginsWatch,
        installedPlugin: module.installedPlugin,
      },
    }).go("Plugins");
  return { calls, open };
}

const openAvailable = () => fireEvent.click(screen.getByRole("tab", { name: "Available" }));
const entry = (name: string) => screen.findByRole("region", { name });
const statuses = () => screen.getAllByRole("status").map((status) => status.textContent);
const press = (within_: HTMLElement, name: string) =>
  fireEvent.click(within(within_).getByRole("button", { name }));

describe("the plugins of a repository on the plugins page", () => {
  it("asks no repository before Available is opened or updates are checked", async () => {
    const calls = show({ plugins: [installedClock] });
    await entry("Clock");
    await waitFor(() => expect(statuses()).toContain("Not looked for updates yet."));
    expect(calls).toEqual([]);
    openAvailable();
    await entry("Alarm");
    expect(calls).toEqual(["read main ifOld"]);
  });

  it("marks an available update and installs it after its new permissions were confirmed", async () => {
    const calls = show({
      plugins: [installedClock],
      afterRead: withUpdate,
      download: { ...staged, upgradeFrom: "1.0.0" },
    });
    const clock = await entry("Clock");
    fireEvent.click(await screen.findByRole("button", { name: "Look now" }));
    await within(clock).findByRole("button", { name: "Update to 1.1.0…" });
    const category = screen.getByRole("button", { name: "Plugins" });
    expect(category.getAttribute("aria-description")).toBe("1 update");
    expect(clock.textContent).toContain("Version 1.0.0 was withdrawn: It stopped at noon.");
    press(clock, "Update to 1.1.0…");
    const confirm = await screen.findByRole("dialog", { name: "Update Clock from 1.0.0 to 1.1.0?" });
    const asked = within(confirm).getAllByRole("listitem");
    expect(asked.map((permission) => permission.textContent)).toEqual([
      "New: Read your files",
      "New: Connect to zones.example.org from the server",
      "Connect to time.example.org from the server",
    ]);
    press(confirm, "Install");
    await waitFor(() =>
      expect(calls).toEqual([
        "read main now",
        "download main clock 1.1.0",
        "confirm staged-token-0001 keepData=no",
      ]),
    );
  });

  it("lists plugins with an update first, in an order taken when the index was read", async () => {
    const other = { ...installedClock, id: "alarm", name: "Alarm" };
    const plugins = [{ ...other, id: "zip", name: "Zip", source: "builtin" as const }, installedClock, other];
    show({ plugins, afterRead: withUpdate, download: { ...staged, upgradeFrom: "1.0.0" } });
    const names = () =>
      within(screen.getByRole("list", { name: "Installed" }))
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-label"));
    await entry("Clock");
    expect(names()).toEqual(["Alarm", "Clock", "Zip"]);
    fireEvent.click(await screen.findByRole("button", { name: "Look now" }));
    await waitFor(() => expect(names()).toEqual(["Clock", "Alarm", "Zip"]));
    // The update now waits for the restart, and the page keeps its order.
    press(await entry("Clock"), "Update to 1.1.0…");
    const confirm = await screen.findByRole("dialog", { name: /^Update Clock/ });
    plugins[1] = { ...installedClock, pending: { kind: "upgrade", version: "1.1.0" } };
    press(confirm, "Install");
    await waitFor(async () =>
      expect((await entry("Clock")).textContent).toContain("Updates to 1.1.0 after restart"),
    );
    expect(names()).toEqual(["Clock", "Alarm", "Zip"]);
  });

  it("keeps a downloaded package while the page is closed and asks when it opens again", async () => {
    const download = Promise.withResolvers<StagedPluginDto>();
    const { calls, open } = app({ known: read, download: download.promise });
    open();
    openAvailable();
    press(await entry("Clock"), "Install 1.1.0…");
    cleanup();
    download.resolve(staged);
    await download.promise;
    open();
    press(await screen.findByRole("dialog", { name: "Install Clock 1.1.0?" }), "Cancel");
    await screen.findByRole("heading", { name: "Plugins" });
    cleanup();
    // It was asked about once.
    open();
    await screen.findByRole("heading", { name: "Plugins" });
    expect(calls.some((call) => call.startsWith("confirm"))).toBe(false);
  });

  it("shows a second package only after the first was decided, without its choice", async () => {
    const download = Promise.withResolvers<StagedPluginDto>();
    const upload = Promise.withResolvers<StagedPluginDto>();
    const other: StagedPluginDto = {
      ...{ ...staged, token: "staged-token-0002", otherSource: true },
      plugin: { ...staged.plugin, id: "alarm", name: "Alarm", version: "3.0.0" },
    };
    const calls = show({ known: read, download: download.promise, upload: upload.promise });
    openAvailable();
    press(await entry("Clock"), "Install 1.1.0…");
    fireEvent.click(screen.getByRole("button", { name: "Install from file…" }));
    await screen.findByRole("button", { name: "Checking the package…" });
    upload.resolve({ ...staged, otherSource: true });
    const first = await screen.findByRole("dialog", { name: "Install Clock 1.1.0?" });
    const keep = (dialog: HTMLElement) =>
      within(dialog).getByRole("checkbox", { name: "Keep its settings and stored data" });
    fireEvent.click(keep(first));
    download.resolve(other);
    await download.promise;
    press(screen.getByRole("dialog", { name: "Install Clock 1.1.0?" }), "Install");
    const second = await screen.findByRole("dialog", { name: "Install Alarm 3.0.0?" });
    expect(keep(second)).toHaveProperty("checked", false);
    // The rest of a double click on the first one.
    for (const name of ["Install", "Cancel"]) {
      fireEvent.click(within(second).getByRole("button", { name }), { detail: 2 });
    }
    expect(second.isConnected).toBe(true);
    press(second, "Install");
    const confirmed = () => calls.filter((call) => call.startsWith("confirm"));
    await waitFor(() =>
      expect(confirmed()).toEqual([
        "confirm staged-token-0001 keepData=true",
        "confirm staged-token-0002 keepData=no",
      ]),
    );
  });

  it("installs from Available and finds a plugin by its description", async () => {
    const calls = show({});
    openAvailable();
    await entry("Alarm");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search plugins" }), {
      target: { value: "time" },
    });
    expect(screen.queryByRole("region", { name: "Alarm" })).toBeNull();
    press(await entry("Clock"), "Install 1.1.0…");
    const confirm = await screen.findByRole("dialog", { name: "Install Clock 1.1.0?" });
    expect(confirm.textContent).not.toContain("New: ");
    press(confirm, "Cancel");
    // The tab stays; nothing was installed.
    expect(screen.getByRole("tab", { name: "Available" }).getAttribute("aria-selected")).toBe("true");
    expect(calls.slice(0, 2)).toEqual(["read main ifOld", "download main clock 1.1.0"]);
    expect(calls.some((call) => call.startsWith("confirm"))).toBe(false);
  });

  it("lists the versions, pre-releases on demand, and says why one cannot be installed", async () => {
    const calls = show({ known: read });
    openAvailable();
    const clock = await entry("Clock");
    press(clock, "Clock, versions");
    const rows = () =>
      within(within(clock).getByRole("list", { name: "Versions" }))
        .getAllByRole("listitem")
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      "1.1.02 KiBRelease notesInstall 1.1.0…",
      "1.0.0Withdrawn: It stopped at noon.",
      "0.9.02 KiB · Does not fit: it needs the plugin API ^0.1.0, this fdash has 0.6.0",
    ]);
    fireEvent.click(within(clock).getByRole("checkbox", { name: "Show pre-releases" }));
    expect(rows()[0]).toContain("2.0.0-beta.1Pre-release");
    press(clock, "Install 2.0.0-beta.1…");
    await screen.findByRole("dialog", { name: "Install Clock 1.1.0?" });
    expect(calls).toContain("download main clock 2.0.0-beta.1");
  });

  it("shows an installed plugin as installed in Available, without a way to remove it there", async () => {
    show({ plugins: [installedClock], known: read });
    openAvailable();
    const clock = await entry("Clock");
    expect(clock.textContent).toContain("Installed: version 1.0.0");
    expect(within(clock).queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("asks what becomes of the data of an uploaded plugin of the same id", async () => {
    const { repository: _, ...uploaded } = installedClock;
    const calls = show({
      plugins: [uploaded],
      known: read,
      download: { ...staged, upgradeFrom: "1.2.0", downgrade: true, otherSource: true },
    });
    openAvailable();
    const clock = await entry("Clock");
    expect(clock.textContent).toContain("not from this repository");
    press(clock, "Install 1.1.0 from here…");
    const confirm = await screen.findByRole("dialog", { name: "Update Clock from 1.2.0 to 1.1.0?" });
    expect(confirm.textContent).toContain("older than the installed one");
    fireEvent.click(within(confirm).getByRole("checkbox", { name: "Keep its settings and stored data" }));
    press(confirm, "Install");
    await waitFor(() => expect(calls).toContain("confirm staged-token-0001 keepData=true"));
  });

  it("stays calm when the repository is not available, and shows what it knew before", async () => {
    show({ plugins: [installedClock], known: read, afterRead: { ...read, problem: "notAvailable" } });
    openAvailable();
    await waitFor(() =>
      expect(statuses().join()).toMatch(
        /This plugin repository is not available now.*What you see here was read/,
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await entry("Alarm");
    fireEvent.click(screen.getByRole("tab", { name: /^Installed/ }));
    await entry("Clock");
  });

  it("says that a repository has no plugins yet, and not that of one it could not read", async () => {
    const none = "The plugin repository has no plugins yet";
    show({ afterRead: { ...read, plugins: [] } });
    openAvailable();
    const panel = () => screen.getByRole("tabpanel", { name: "Available" }).textContent;
    await waitFor(() => expect(panel()).toContain(none));
    cleanup();
    show({ afterRead: { ...unread, problem: "unreachable" } });
    openAvailable();
    await waitFor(() => expect(statuses()).toContain("The plugin repository cannot be reached."));
    expect(statuses().join()).not.toContain("Not looked");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(panel()).not.toContain(none);
  });

  it("says in the entry why a download failed", async () => {
    show({
      known: read,
      download: { kind: "api", code: "IO_ERROR", message: "", details: { problem: "wrongChecksum" } },
    });
    openAvailable();
    const clock = await entry("Clock");
    press(clock, "Install 1.1.0…");
    expect((await within(clock).findByRole("alert")).textContent).toContain(
      "not the one the plugin repository names",
    );
  });

  it("says on a plugin's page where it came from, and offers its other versions there", async () => {
    const calls = show({ plugins: [installedClock], known: read });
    press(await entry("Clock"), "Clock");
    expect(screen.getAllByRole("definition").map((fact) => fact.textContent)).toContain("Test plugins");
    fireEvent.click(await screen.findByRole("button", { name: "Other versions…" }));
    fireEvent.click(screen.getByRole("button", { name: "Install 1.1.0…" }));
    await screen.findByRole("dialog", { name: "Install Clock 1.1.0?" });
    expect(calls).toEqual(["download main clock 1.1.0"]);
  });
});
