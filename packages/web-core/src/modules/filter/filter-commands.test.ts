import { describe, expect, it } from "vitest";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../../workspace/workspace-state.ts";
import { filterCommands } from "./filter-commands.ts";

describe("the filter's commands", () => {
  it("open and close the filter of the active tab or of the tab they target", async () => {
    const open = new Set<string>();
    const registry = new CommandRegistry<BrowseContext>();
    for (const command of filterCommands({
      open: (tabId) => void open.add(tabId),
      close: (tabId) => void open.delete(tabId),
      isOpen: (tabId) => open.has(tabId),
    })) {
      registry.register(command);
    }
    const context: BrowseContext = {
      workspace: createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
      dispatch: () => undefined,
      newTabId: () => "new",
      tabDefaults: DEFAULT_TAB_DEFAULTS,
      rowsOf: () => [],
      pageSize: 1,
      mountFile: async () => false,
      downloadFile: () => undefined,
      refresh: async () => true,
      editPath: () => undefined,
      showInfo: () => undefined,
    };
    expect(registry.isEnabled("filter.close", context)).toBe(false);
    await registry.execute("filter.open", context);
    expect([...open]).toEqual(["l1"]);
    expect(registry.isEnabled("filter.close", context)).toBe(true);
    await registry.execute("filter.open", { ...context, targetTabId: "r1" });
    await registry.execute("filter.close", context);
    expect([...open]).toEqual(["r1"]);
  });
});
