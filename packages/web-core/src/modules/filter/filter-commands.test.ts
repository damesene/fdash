import { describe, expect, it } from "vitest";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { addKindWithoutListing, fakeBrowseContext, tabWithoutListing } from "../../testing/index.ts";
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
    const context = fakeBrowseContext({ newTabId: () => "new", pageSize: 1 });
    expect(registry.isEnabled("filter.close", context)).toBe(false);
    await registry.execute("filter.open", context);
    expect([...open]).toEqual(["l1"]);
    expect(registry.isEnabled("filter.close", context)).toBe(true);
    await registry.execute("filter.open", { ...context, targetTabId: "r1" });
    await registry.execute("filter.close", context);
    expect([...open]).toEqual(["r1"]);
  });

  it("open nothing in a tab that lists nothing", () => {
    const removeKind = addKindWithoutListing();
    try {
      const [open] = filterCommands({ open: () => undefined, close: () => undefined, isOpen: () => false });
      const context = fakeBrowseContext({ newTabId: () => "new", pageSize: 1 });
      const [left, right] = context.workspace.panels;
      const page = tabWithoutListing("page", { rootId: "media", segments: ["docs"] });
      const workspace = {
        ...context.workspace,
        panels: [{ ...left, tabs: [page], activeTabId: page.id }, right] as const,
      };
      expect(open?.isEnabled?.(context)).toBe(true);
      expect(open?.isEnabled?.({ ...context, workspace })).toBe(false);
    } finally {
      removeKind();
    }
  });
});
