import type { BrowseContext } from "../commands/browse-context.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";

/**
 * A `BrowseContext` for tests: two panels (`left`, `right`) with one tab each (`l1`, `r1`) on the
 * roots overview, no rows, a page of 10 rows, and calls that do nothing (`mountFile` mounts
 * nothing, `refresh` loads). A test names only what it works with; a field added to the context
 * gets its default here, in one place.
 */
export function fakeBrowseContext(overrides: Partial<BrowseContext> = {}): BrowseContext {
  return {
    workspace: createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
    dispatch: () => undefined,
    newTabId: () => "t",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () => [],
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    noteTabMove: () => undefined,
    editPath: () => undefined,
    showInfo: () => undefined,
    ...overrides,
  };
}
