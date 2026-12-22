import { type EntryDto, formatSegmentText, type PluginDto, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { actionBar } from "../../commands/action-bar.ts";
import { DEFAULT_ACTION_BAR_ORDER } from "../../commands/action-bar-order.ts";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { type MenuState, menuCommandIds } from "../../commands/menus.ts";
import { entryRows, nameCollator, viewEntries, withParentRow } from "../../listing/listing-view.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { type DownloadFormat, downloadFormats } from "./download-formats.ts";
import { folderDownloadCommands } from "./folder-download-commands.ts";

const photos: VfsPathDto = { rootId: "media", segments: ["photos"] };

function entry(name: string, kind: EntryDto["kind"] = "file"): EntryDto {
  return {
    path: { ...photos, segments: [...photos.segments, name] },
    displayName: name,
    kind,
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  };
}

const ENTRIES = [entry("a.jpg"), entry("b.jpg"), entry("trip", "directory")];

function plugin(id: string, source: PluginDto["source"], downloads: PluginDto["downloads"]): PluginDto {
  return {
    id,
    name: id,
    version: "1.0.0",
    source,
    status: "enabled",
    permissions: { fs: "read", network: [] },
    commands: [],
    ...(downloads === undefined ? {} : { downloads }),
  };
}

const ZIP = { operationId: "pack", label: "Zip archive", extension: ".zip", mime: "application/zip" };
const TAR = { operationId: "tar", label: "Tar archive", extension: ".tar", mime: "application/x-tar" };

function setup(formats: readonly DownloadFormat[]) {
  let workspace: WorkspaceState = workspaceReducer(
    createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
    { type: "navigate", location: photos },
  );
  const calls: string[] = [];
  const registry = new CommandRegistry<BrowseContext>();
  const commands = folderDownloadCommands({
    formats: () => formats,
    download: (sources, format) =>
      void calls.push(
        `${format.pluginId}: ${sources.map((path) => formatSegmentText(path.segments.at(-1) ?? "")).join(", ")}`,
      ),
    chooseFormat: (sources) => void calls.push(`choose: ${sources.length}`),
  });
  for (const command of commands) registry.register(command);
  const context = (): BrowseContext => ({
    workspace,
    dispatch: (action) => {
      workspace = workspaceReducer(workspace, action);
    },
    newTabId: () => "t",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () =>
      withParentRow(
        viewEntries(entryRows(ENTRIES), {
          sort: { key: "name", dir: "asc" },
          showHidden: false,
          collator: nameCollator("en"),
        }),
        activeTab(workspace).location,
      ),
    pageSize: 3,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
  });
  const enabled = (id: string) => registry.isEnabled(id, context());
  return { registry, context, calls, enabled };
}

describe("download formats", () => {
  it("lists the enabled plugins' formats, third-party before built-in, the user's choice first", () => {
    const plugins = [
      plugin("archive-zip", "builtin", [ZIP]),
      plugin("acme-tar", "installed", [TAR]),
      { ...plugin("off", "installed", [ZIP]), status: "disabled" as const },
      plugin("viewer", "builtin", undefined),
    ];
    expect(downloadFormats(plugins, null).map((format) => format.pluginId)).toEqual([
      "acme-tar",
      "archive-zip",
    ]);
    const chosen = downloadFormats(plugins, { pluginId: "archive-zip", operationId: "pack" });
    expect(chosen.map((format) => `${format.pluginId}.${format.operationId}`)).toEqual([
      "archive-zip.pack",
      "acme-tar.tar",
    ]);
    // A choice no longer offered falls back to the ranking.
    expect(downloadFormats(plugins, { pluginId: "gone", operationId: "x" })[0]?.pluginId).toBe("acme-tar");
    expect(downloadFormats([], null)).toEqual([]);
  });
});

describe("folder download commands", () => {
  const zip = downloadFormats([plugin("archive-zip", "builtin", [ZIP])], null);
  const two = downloadFormats(
    [plugin("archive-zip", "builtin", [ZIP]), plugin("acme-tar", "installed", [TAR])],
    null,
  );

  it("download a folder or several items in the default format; one file is the core's", async () => {
    const { registry, context, calls, enabled } = setup(zip);
    context().dispatch({ type: "setCursor", name: "a.jpg" });
    expect(enabled("entry.downloadItems")).toBe(false);
    context().dispatch({ type: "setCursor", name: "trip" });
    expect(enabled("entry.downloadItems")).toBe(true);
    await registry.execute("entry.downloadItems", context());
    context().dispatch({ type: "select", names: ["a.jpg", "b.jpg"], mode: "replace" });
    await registry.execute("entry.downloadItems", context());
    expect(calls).toEqual(["archive-zip: trip", "archive-zip: a.jpg, b.jpg"]);
    // With one format there is nothing to choose.
    expect(enabled("entry.downloadAs")).toBe(false);
  });

  it("offer Download as… with two formats, and nothing without one", async () => {
    const offered = setup(two);
    offered.context().dispatch({ type: "setCursor", name: "trip" });
    expect(offered.enabled("entry.downloadAs")).toBe(true);
    await offered.registry.execute("entry.downloadAs", offered.context());
    expect(offered.calls).toEqual(["choose: 1"]);
    const none = setup([]);
    none.context().dispatch({ type: "setCursor", name: "trip" });
    expect(none.enabled("entry.downloadItems")).toBe(false);
    expect(none.enabled("entry.downloadAs")).toBe(false);
  });

  it("are listed after the core's Download only where they apply", () => {
    const state = (enabled: readonly string[]): MenuState => ({
      selectionMode: true,
      selectionCount: 2,
      hasDraft: false,
      actionBar: { order: DEFAULT_ACTION_BAR_ORDER, slots: { browsing: 7, selection: 6 } },
      isEnabled: (id) => enabled.includes(id),
      lookOf: (id) => ({ titleKey: id, icon: "command", fromPlugin: false }),
    });
    const file = menuCommandIds("file", state(["entry.downloadItems", "entry.downloadAs"]));
    expect(file).not.toContain("entry.download");
    expect(file.slice(file.indexOf("entry.downloadItems"), file.indexOf("entry.downloadItems") + 2)).toEqual([
      "entry.downloadItems",
      "entry.downloadAs",
    ]);
    expect(menuCommandIds("file", state([]))).not.toContain("entry.downloadItems");
    const more = (enabled: readonly string[]) =>
      actionBar({
        selectionMode: true,
        hasDraft: false,
        order: DEFAULT_ACTION_BAR_ORDER,
        slots: 6,
        isEnabled: (id) => enabled.includes(id),
      }).flatMap((item) => (item.kind === "menu" ? item.commandIds : [item.commandId]));
    expect(more(["entry.downloadItems"])).toContain("entry.downloadItems");
    expect(more([])).not.toContain("entry.downloadItems");
    expect(more([])).not.toContain("entry.downloadAs");
  });
});
