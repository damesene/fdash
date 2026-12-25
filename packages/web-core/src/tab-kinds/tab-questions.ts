/**
 * What the app asks a tab, one function per question; the tab's kind answers (ADR-0038). The model,
 * the strips and the shell use these and know neither the kinds nor what a kind keeps in a tab.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/tab-location.ts";
import type { TabDefaults } from "./folder/folder-data.ts";
import { kindOf, TAB_KINDS } from "./registry.ts";
import type { KindTab, TabIcon, TabNames } from "./tab-kind.ts";

/**
 * The folder a tab belongs to (`null`: the roots overview): the one it lists, or for a tab of another
 * kind the one its kind answers. It is what the address, a new tab and "copy path" start from.
 */
export function folderOf(tab: KindTab): TabLocation {
  return kindOf(tab).folder(tab.kindData);
}

/** What the tab's icon shows. */
export function tabIcon(tab: KindTab): TabIcon {
  return kindOf(tab).icon(tab.kindData);
}

/** The labels from the root down to the tab's own name, the last one. */
export function tabNamePath(tab: KindTab, names: TabNames): readonly string[] {
  return kindOf(tab).namePath(tab.kindData, names);
}

/** The paths the tab shows: archives they lie in stay open. */
export function tabOpenPaths(tab: KindTab): readonly VfsPathDto[] {
  return kindOf(tab).openPaths(tab.kindData);
}

/** Whether a saved tab set may hold the tab. */
export function belongsInTabSets(tab: KindTab): boolean {
  return kindOf(tab).inTabSets;
}

/** What a copy of the tab in the other panel starts with. */
export function copiedKind(tab: KindTab): KindTab {
  return { kindId: tab.kindId, kindData: kindOf(tab).copy(tab.kindData) };
}

/** What the tab's kind keeps of it in the stored workspace. */
export interface StoredKind {
  readonly kind: string;
  /** The version of `data`, counted by the kind (`TabDataCodec`). */
  readonly dataVersion: number;
  readonly data: unknown;
}

export function encodeKind(tab: KindTab): StoredKind {
  const { codec } = kindOf(tab);
  return { kind: tab.kindId, dataVersion: codec.version, data: codec.encode(tab.kindData) };
}

/** Reads {@link StoredKind} back; `undefined`: a kind this version does not have, or damaged data. */
export function decodeKind(stored: Record<string, unknown>, defaults: TabDefaults): KindTab | undefined {
  if (typeof stored.kind !== "string") return undefined;
  const kindData = TAB_KINDS.get(stored.kind)?.codec.decode(stored.dataVersion, stored.data, defaults);
  return kindData === undefined ? undefined : { kindId: stored.kind, kindData };
}
