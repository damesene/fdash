import type { CoreModule } from "../core-module.ts";
import { tabSetCommands } from "./tab-set-commands.ts";

/** Tab sets as a module (ADR-0031): "Save tab set" follows "Set as home" in the tab menu. */
export const TAB_SETS_MODULE: CoreModule = {
  id: "tab-sets",
  menus: [{ menu: "tab", commandId: "tabSet.save", after: "tab.setHome" }],
  commands: tabSetCommands,
};
