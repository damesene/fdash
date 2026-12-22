import type { CoreModule } from "../core-module.ts";
import { tabSetCommands } from "./tab-set-commands.ts";

/**
 * Tab sets as a module (ADR-0031): "Save tab set" follows "Set as home" in the tab menu, and
 * "Tab sets…" (the menu of the saved sets) follows it (owner decision 2026-12-22).
 */
export const TAB_SETS_MODULE: CoreModule = {
  id: "tab-sets",
  menus: [
    { menu: "tab", commandId: "tabSet.save", after: "tab.setHome" },
    { menu: "tab", commandId: "tabSet.choose", after: "tabSet.save" },
  ],
  commands: tabSetCommands,
};
