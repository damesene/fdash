import type { CoreModule } from "../core-module.ts";
import { filterCommands } from "./filter-commands.ts";

/**
 * Type to filter as a module (owner decision 2026-12-21): no default keys (typing in a file list
 * opens it; `*` belongs to the selection), and "Filter" in the phone's browsing list right after
 * Sort, so it is one of the bar's icons on a typical phone.
 */
export const FILTER_MODULE: CoreModule = {
  id: "filter",
  actionBar: [{ mode: "browsing", commandId: "filter.open", after: "view.sortMenu" }],
  commands: filterCommands,
};
