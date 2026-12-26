/**
 * Tab kinds (ADR-0038): what a tab shows (a folder, a file in a viewer, a plugin's page) is one entry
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
export type TabIcon = "roots" | "folder" | "file" | "plugin";

/** Where a tab is in the stored workspace: ids are new after a reload. */
export interface TabPlace {
  readonly panel: number;
  readonly index: number;
}

/** What a kind reads its data back with. */
export interface DecodeContext {
  /** The view options tabs followed when they were stored. */
  readonly defaults: TabDefaults;
  /** The id a stored tab has now. */
  readonly tabAt: (place: TabPlace) => string | undefined;
}

/** How a kind's data is stored with the workspace, versioned by the kind itself. */
export interface TabDataCodec<Data> {
  readonly version: number;
  /** Plain JSON; may leave out what matters only while the app runs. A tab it names is stored by its place. */
  encode(data: Data, placeOf: (tabId: string) => TabPlace | null): unknown;
  /** The data stored by `version`; `undefined` when it cannot be used, and the tab is dropped. */
  decode(version: unknown, value: unknown, context: DecodeContext): Data | undefined;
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
  /** Its tabs are opened from another one: closed, they show what they covered, also when nobody knows the opener any more. */
  readonly openedFromTab: boolean;
  /** The id of the tab it was opened from, shown again when it goes; that tab may be gone. */
  opener(data: Data): string | null;
  /**
   * The keys that mean something else while a tab of the kind is active: chord to command id.
   * `chordsOf`: the user's keys of a command.
   */
  keys(chordsOf: (commandId: string) => readonly string[]): ReadonlyMap<string, string>;
  /**
   * The command that leaves the tab: Back runs it before it changes folders. `null`: Back does not leave
   * tabs of this kind.
   */
  readonly leaveCommand: string | null;
  /**
   * What the app keeps of a tab shown in a window of its own when that window reports what it shows;
   * the window knows no other tabs. `null`: tabs of this kind cannot have a window of their own.
   */
  readonly detached: {
    merge(kept: Data, reported: Data): Data;
    /** What the other window needs and the stored tab leaves out: added to what the codec encodes, and read back from it. */
    readonly extra?: { encode(data: Data): object; decode(data: Data, value: Record<string, unknown>): Data };
  } | null;
  /** What a copy of the tab in the other panel starts with. */
  copy(data: Data): Data;
}
