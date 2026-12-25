/**
 * Tab kinds (ADR-0038): what a tab shows (a folder, later a viewer or a plugin's page) is one entry
 * of a registry (`registry.ts`). The workspace model, the tab strips and the shell ask the kind; no
 * code outside a kind's own folder compares kinds (`tab-kinds.test.ts` in tooling/architecture).
 */
import type { RootDto, VfsPathDto } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/tab-location.ts";

/** What names of tabs are made from: the roots with their labels, and the roots overview's name. */
export interface TabNames {
  readonly roots: readonly RootDto[];
  readonly rootsLabel: string;
}

/** What a tab's icon shows, by meaning; the UI maps it to a drawing. */
export type TabIcon = "roots" | "folder";

/**
 * One kind of tab. `Data` is plain JSON the kind owns. The functions are pure. They are declared as
 * methods, so the registry can hold kinds of different data; a tab's data is always made by its kind.
 */
export interface TabKind<Data> {
  /** Stable: it is part of the stored workspace. */
  readonly id: string;
  /** Whether a saved tab set may hold its tabs. */
  readonly inTabSets: boolean;
  /**
   * The labels from the root down to the tab's own name, the last one. A strip shows the name alone,
   * and as much of the rest as tells it from tabs of the same name (`tabTitles`).
   */
  namePath(data: Data, names: TabNames): readonly string[];
  icon(data: Data): TabIcon;
  /** The folder the tab belongs to (the address, a new tab, copying the path); `null`: the roots. */
  folder(data: Data): TabLocation;
  /** The paths the tab shows: archives they lie in stay open (`mounts.inUse`). */
  openPaths(data: Data): readonly VfsPathDto[];
}
