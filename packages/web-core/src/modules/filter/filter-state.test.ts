import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { BROWSE_COMMANDS } from "../../commands/browse-commands.ts";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { entryRows, nameCollator, viewEntries, withParentRow } from "../../listing/listing-view.ts";
import { narrowingChange, narrowView } from "../../listing/narrowing.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import {
  closeFilter,
  type FilterState,
  filterNarrowing,
  NO_FILTERS,
  reconcileFilters,
  setFilter,
  typeInFilter,
} from "./filter-state.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const other: VfsPathDto = { rootId: "media", segments: ["other"] };
const NAMES = ["MyFolder", "my-folder", "notes.txt", "Česky.md", "fm"];

const rows = withParentRow(
  viewEntries(
    entryRows(
      NAMES.map(
        (name): EntryDto => ({
          path: { ...docs, segments: [...docs.segments, name] },
          displayName: name,
          kind: "file",
          size: 1,
          mtimeMs: 0,
          isHidden: false,
        }),
      ),
    ),
    { sort: { key: "name", dir: "asc" }, showHidden: false, collator: nameCollator("en") },
  ),
  docs,
);

function setup() {
  let workspace: WorkspaceState = workspaceReducer(
    createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
    { type: "navigate", location: docs },
  );
  let filters: FilterState = NO_FILTERS;
  const shown = () => {
    const narrowing = filterNarrowing(filters[activeTab(workspace).id]);
    return narrowing === null ? rows : narrowView(rows, narrowing);
  };
  const dispatch = (action: WorkspaceAction) => {
    workspace = workspaceReducer(workspace, action);
  };
  /** What the app does after the view changed: unmark what is hidden, move the cursor. */
  const settle = () => {
    const change = narrowingChange(activeTab(workspace), shown());
    if (change.unmark.length > 0) dispatch({ type: "select", names: change.unmark, mode: "remove" });
    if (change.cursor !== undefined) dispatch({ type: "setCursor", name: change.cursor });
  };
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of BROWSE_COMMANDS) registry.register(command);
  const context = (): BrowseContext => ({
    workspace,
    dispatch,
    newTabId: () => "new",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () => shown(),
    pageSize: 3,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
  });
  return {
    run: (id: string) => registry.execute(id, context()),
    filter: (query: string) => {
      filters = setFilter(filters, activeTab(workspace), query);
      settle();
    },
    clear: () => {
      filters = closeFilter(filters, activeTab(workspace).id);
      settle();
    },
    dispatch,
    tab: () => activeTab(workspace),
    shownNames: () => shown().map((row) => row.name),
    filters: () => filters,
    workspace: () => workspace,
  };
}

describe("the filters of the tabs", () => {
  it("open with the first typed character, grow as the user types and close", () => {
    const tab = { ...activeTab(createWorkspace({ panels: ["a", "b"], tabs: ["t", "u"] })), location: docs };
    const typed = typeInFilter(typeInFilter(NO_FILTERS, tab, "m"), tab, " f");
    expect(typed).toEqual({ t: { query: "m f", location: docs } });
    expect(setFilter(typed, tab)).toBe(typed);
    expect(setFilter(NO_FILTERS, tab)).toEqual({ t: { query: "", location: docs } });
    expect(closeFilter(typed, "t")).toEqual({});
    expect(closeFilter(typed, "other")).toBe(typed);
  });

  it("narrow only with a query that is not blank", () => {
    expect(filterNarrowing(undefined)).toBeNull();
    expect(filterNarrowing({ query: "  ", location: docs })).toBeNull();
    expect(filterNarrowing({ query: "m f", location: docs })?.serverFilter).toBe("m f");
  });

  it("end when their tab shows another folder or closes, and stay on a reload of the same folder", () => {
    let workspace = workspaceReducer(createWorkspace({ panels: ["a", "b"], tabs: ["t", "u"] }), {
      type: "navigate",
      location: docs,
    });
    const filters = setFilter(NO_FILTERS, activeTab(workspace), "x");
    expect(reconcileFilters(filters, workspace)).toBe(filters);
    workspace = workspaceReducer(workspace, { type: "navigate", location: other });
    expect(reconcileFilters(filters, workspace)).toEqual({});
    expect(reconcileFilters({ gone: { query: "x", location: docs } }, workspace)).toEqual({});
  });

  it("keep each tab's own filter", () => {
    const { filter, dispatch, tab, filters, workspace } = setup();
    filter("note");
    const first = tab().id;
    dispatch({ type: "openTab", panel: 0, id: "l2", location: docs, defaults: DEFAULT_TAB_DEFAULTS });
    expect(tab().id).toBe("l2");
    expect(filters()[first]?.query).toBe("note");
    expect(filters().l2).toBeUndefined();
    expect(reconcileFilters(filters(), workspace())).toBe(filters());
  });
});

describe("a filtered tab", () => {
  it("shows the parent row and the matches; m f finds MyFolder and my-folder, never fm", () => {
    const { filter, shownNames } = setup();
    filter("m f");
    expect(shownNames()).toEqual(["..", "my-folder", "MyFolder"]);
    filter("cesky");
    expect(shownNames()).toEqual(["..", "Česky.md"]);
  });

  it("unmarks what it hides, keeps marks that still match, and never brings marks back", () => {
    const { filter, clear, dispatch, tab } = setup();
    dispatch({ type: "select", names: ["MyFolder", "my-folder", "notes.txt"], mode: "replace" });
    filter("folder");
    expect(tab().selection).toEqual(["MyFolder", "my-folder"]);
    filter("my-");
    expect(tab().selection).toEqual(["my-folder"]);
    clear();
    expect(tab().selection).toEqual(["my-folder"]);
  });

  it("selects all and inverts only what it shows", async () => {
    const { filter, clear, run, tab } = setup();
    filter("folder");
    await run("selection.all");
    expect(tab().selection).toEqual(["my-folder", "MyFolder"]);
    clear();
    expect(tab().selection).toEqual(["my-folder", "MyFolder"]);
    filter("o");
    await run("selection.invert");
    // Shown: Česky.md? no; my-folder, MyFolder, notes.txt; invert marks notes.txt only.
    expect(tab().selection).toEqual(["notes.txt"]);
  });

  it("keeps the cursor on its row while shown, else moves it to the first shown row", () => {
    const { filter, dispatch, tab } = setup();
    dispatch({ type: "setCursor", name: "notes.txt" });
    filter("note");
    expect(tab().cursor).toBe("notes.txt");
    filter("m f");
    expect(tab().cursor).toBe("my-folder");
  });
});
