/**
 * Tab kinds (ADR-0038): what a tab shows (a folder, later a viewer or a plugin's page) is one entry
 * of a registry (`registry.ts`). The workspace model, the tab strips and the shell ask the kind; no
 * code outside a kind's own folder compares kinds (`tab-kinds.test.ts` in tooling/architecture).
 */
import type { RootDto, VfsPathDto } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/tab-location.ts";
import type { TabDefaults } from "./folder/folder-data.ts";

/**
 * The part of a tab that is its kind's. Only `tab-kinds/` reads these two fields; other code asks
 * (`tab-questions.ts`, a kind's own entry). Their names are used for nothing else, so the check
 * (`tab-kinds.test.ts` in tooling/architecture) finds every read by name.
 */
export interface KindTab {
  /** The id of its {@link TabKind}. */
  readonly kindId: string;
  /** Plain data made and read by that kind alone. */
  readonly kindData: unknown;
}

/** What names of tabs are made from: the roots with their labels, and the roots overview's name. */
export interface TabNames {
  readonly roots: readonly RootDto[];
  readonly rootsLabel: string;
}

/** What a tab's icon shows, by meaning; the UI maps it to a drawing. */
export type TabIcon = "roots" | "folder";

/** How a kind's data is stored with the workspace, versioned by the kind itself. */
export interface TabDataCodec<Data> {
  readonly version: number;
  /** Plain JSON; may leave out what matters only while the app runs. */
  encode(data: Data): unknown;
  /**
   * The data stored by `version`; `undefined` when it cannot be used, and the tab is dropped.
   * `defaults`: the view options tabs followed when they were stored.
   */
  decode(version: unknown, value: unknown, defaults: TabDefaults): Data | undefined;
}

/**
 * One kind of tab. `Data` is plain JSON the kind owns. The functions are pure. They are declared as
 * methods, so the registry can hold kinds of different data; a tab's data is always made by its kind.
 */
export interface TabKind<Data> {
  /** Stable: it is part of the stored workspace. */
  readonly id: string;
  /** Whether a saved tab set may hold its tabs. */
  readonly inTabSets: boolean;
  readonly codec: TabDataCodec<Data>;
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
  /** What a copy of the tab in the other panel starts with. */
  copy(data: Data): Data;
}
