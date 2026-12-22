import type { StoredTabSet } from "@fdash-app/web-core";
import type { ModuleHost } from "../web-module.ts";

/** The save dialog while it is open: whether it waits for the core and the last error. */
export interface SavingTabSet {
  readonly busy: boolean;
  readonly error: string | null;
}

/** What the module's components read from and do through its runtime. */
export interface TabSetsState {
  readonly host: ModuleHost;
  /** The saved sets, by name. */
  readonly sets: readonly StoredTabSet[];
  readonly saving: SavingTabSet | null;
  /** Saves the tabs taken when the dialog opened under `name`. */
  save(name: string): void;
  closeSave(): void;
  /** Closes the menu of the saved sets ("Tab sets…"). */
  closeMenu(): void;
}
