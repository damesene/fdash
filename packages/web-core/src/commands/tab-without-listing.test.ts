import type { EntryDto, JobDto, PluginDto, VfsPathDto } from "@fdash-app/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { entryRows, nameCollator, viewEntries } from "../listing/listing-view.ts";
import { folderChanges, replayActions } from "../navigation/replay.ts";
import { type PluginCommandContext, pluginCommands } from "../plugins/plugin-commands.ts";
import { dropVerdict, uploadDropVerdict } from "../targets/drop-verdict.ts";
import { resolveTransferTarget } from "../targets/target-resolver.ts";
import { addKindWithoutListing, fakeBrowseContext, tabWithoutListing } from "../testing/index.ts";
import {
  activeFolder,
  activeTab,
  createTab,
  DEFAULT_TAB_DEFAULTS,
  folderOf,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { Command } from "./command-registry.ts";
import { CORE_COMMANDS, type CoreCommandContext } from "./core-commands.ts";
import { navigateIn } from "./navigation.ts";
import { whenContext } from "./when-context.ts";

/**
 * A tab that belongs to a folder without listing it (ADR-0038): nothing may act on that folder or on
 * its rows, as the user sees neither. A feature module proves the same for its commands. Guards every kind of tab after `folder`.
 */

let removeKind: (() => void) | undefined;
beforeAll(() => {
  removeKind = addKindWithoutListing();
});
afterAll(() => removeKind?.());

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const out: VfsPathDto = { rootId: "media", segments: ["out"] };
const file: EntryDto = {
  path: { rootId: "media", segments: ["docs", "a.txt"] },
  displayName: "a.txt",
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: false,
};
const plugin: PluginDto = {
  id: "checksum",
  name: "checksum",
  version: "1.0.0",
  source: "builtin",
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [{ id: "checksum.run", title: "Run", placements: ["palette"], keys: [] }],
};
const draft = {
  id: "job-1",
  status: "draft",
  draft: { kind: "transfer", mode: "copy", sources: [file.path] },
  label: {},
  createdAt: 1,
} as unknown as JobDto;

/** The page in the left panel, a folder in the right one; `active` has the keyboard. */
function workspace(active: 0 | 1): WorkspaceState {
  const right = createTab("r1", out, DEFAULT_TAB_DEFAULTS, "a.txt");
  return {
    panels: [
      { id: "left", tabs: [tabWithoutListing("page", docs)], activeTabId: "page", shownBefore: [] },
      { id: "right", tabs: [right], activeTabId: "r1", shownBefore: [] },
    ],
    activePanel: active,
    detached: [],
  };
}

type Everything = CoreCommandContext & PluginCommandContext;

function context(active: 0 | 1, dispatched: WorkspaceAction[] = []): Everything {
  // Rows for both panels: a command must not act on them even if a shell handed them out.
  const rows = viewEntries(entryRows([file]), {
    sort: DEFAULT_TAB_DEFAULTS.sort,
    showHidden: false,
    collator: nameCollator("en"),
  });
  const ignore = () => undefined;
  return {
    ...fakeBrowseContext({
      workspace: workspace(active),
      dispatch: (action) => void dispatched.push(action),
      rowsOf: () => rows,
      openContextMenu: ignore,
      openSortMenu: ignore,
    }),
    isWritable: () => true,
    requestAction: ignore,
    askTarget: ignore,
    invokePluginCommand: ignore,
    jobs: [draft],
    clipboard: {
      createDraft: ignore,
      addToDraft: ignore,
      pasteDraft: ignore,
      startDraft: ignore,
      clearDraft: ignore,
      chooseDraft: ignore,
    },
    homeFolder: null,
    setHome: ignore,
    copyPath: ignore,
    toggleJobs: ignore,
    toggleJobsPin: ignore,
    showJob: ignore,
    dismissJobCard: ignore,
    answerJob: ignore,
    runJobAction: ignore,
    showPlaces: ignore,
    showSurface: ignore,
    settingsAvailable: true,
    openSettings: ignore,
    openAbout: ignore,
    statusMessage: null,
    openStatusMessage: ignore,
    dismissStatusMessage: ignore,
  };
}

const COMMANDS: readonly Command<Everything>[] = [...CORE_COMMANDS, ...pluginCommands([plugin])];

const enabled = (at: Everything) =>
  COMMANDS.filter((command) => command.isEnabled?.(at) !== false).map((command) => command.id);

describe("a tab that lists nothing", () => {
  it("leaves only commands for the app, tabs, panels, jobs and places enabled", () => {
    // A new command shows up here: it belongs on this list only if it does not touch the tab's folder.
    expect(enabled(context(0)).sort()).toEqual([
      "app.about",
      "clipboard.clear",
      "jobs.toggle",
      "jobs.togglePin",
      "navigate.home",
      "panel.focusOther",
      "panel.swap",
      "path.copy",
      "places.show",
      "root.chooseLeft",
      "root.chooseRight",
      "settings.open",
      "tab.close",
      "tab.copyToOther",
      "tab.duplicate",
      "tab.goto1",
      "tab.moveToOther",
      "tab.new",
      "tab.setHome",
      "tab.toggleLock",
    ]);
  });

  it("lets the same commands run beside it, in the panel that lists a folder", () => {
    const ids = enabled(context(1));
    for (const id of ["entry.delete", "folder.create", "clipboard.paste", "navigate.parent"])
      expect(ids).toContain(id);
  });

  it("is no target of F5 and F6: they ask for a folder", () => {
    expect(resolveTransferTarget(workspace(1), "dual")).toEqual({ kind: "ask", reason: "noFolderOpposite" });
  });

  it("refuses drops on its panel, its rows and its tab, from the app and from the computer", () => {
    const targets = [
      { kind: "panel", panel: 0 },
      { kind: "row", panel: 0, name: "a.txt", index: 0 },
      { kind: "tab", tabId: "page" },
    ] as const;
    const at = context(1);
    for (const target of targets) {
      const refused = { allowed: false, reason: "noFolder" };
      const items = { from: out, paths: [{ ...out, segments: ["out", "x"] }] };
      expect(dropVerdict(at, target, items, { pointer: "mouse", shift: false })).toEqual(refused);
      expect(uploadDropVerdict(at, target)).toEqual(refused);
    }
  });

  it("answers when clauses as a tab without rows, folder or view options", () => {
    expect(whenContext(context(0))).toMatchObject({
      hasListing: false,
      inFolder: false,
      folderWritable: false,
      rootWritable: false,
      targetCount: 0,
      selectionCount: 0,
    });
    expect(whenContext(context(1))).toMatchObject({ hasListing: true, inFolder: true });
  });

  it("stays when a folder is opened from it: the folder gets a new tab with the user's defaults", () => {
    const dispatched: WorkspaceAction[] = [];
    const defaults = { ...DEFAULT_TAB_DEFAULTS, showHidden: true };
    navigateIn({ ...context(0, dispatched), tabDefaults: defaults }, 0, out);
    expect(dispatched).toEqual([
      { type: "focusPanel", panel: 0 },
      { type: "openTab", panel: 0, id: "t", location: out, defaults, cursor: null },
    ]);
  });

  it("stays on Back and Forward too: the folder of the entry gets a new tab", () => {
    const entry = { loadId: "load", tabId: "page", from: out, to: docs };
    const defaults = { ...DEFAULT_TAB_DEFAULTS, showHidden: true };
    const at = { loadId: "load", newTabId: () => "t", tabDefaults: defaults };
    expect(replayActions(workspace(0), entry, "undo", at)).toEqual([
      { type: "activateTab", tabId: "page" },
      { type: "openTab", panel: 0, id: "t", location: out, defaults, cursor: null },
    ]);
  });

  it("stays when Back shows the folder it belongs to: that folder gets a tab of its own", () => {
    const at = { loadId: "later", newTabId: () => "t", tabDefaults: DEFAULT_TAB_DEFAULTS };
    const actions = replayActions(
      workspace(0),
      { loadId: "load", tabId: "x", from: docs, to: out },
      "undo",
      at,
    );
    expect(actions).toMatchObject([{ type: "openTab", panel: 0, location: docs }]);
  });

  it("makes no folder change itself", () => {
    const moved = tabWithoutListing("page", out);
    const [, right] = workspace(0).panels;
    const after = {
      ...workspace(0),
      panels: [{ id: "left", tabs: [moved], activeTabId: "page", shownBefore: [] }, right] as const,
    };
    expect(folderChanges(workspace(0), after, "load")).toEqual([]);
  });

  it("still belongs to its folder, for the address and a new tab", () => {
    expect(folderOf(activeTab(workspace(0)))).toEqual(docs);
    expect(activeFolder(workspace(0))).toBeUndefined();
  });
});
