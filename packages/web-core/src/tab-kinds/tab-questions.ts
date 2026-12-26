/**
 * What the app asks a tab, one function per question; the tab's kind answers (ADR-0038). The model,
 * the strips and the shell use these and know neither the kinds nor what a kind keeps in a tab.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import { isRecord } from "../workspace/is-record.ts";
import type { TabLocation } from "../workspace/tab-location.ts";
import { kindOf, TAB_KINDS } from "./registry.ts";
import type { DecodeContext, KindTab, TabIcon, TabNames, TabPlace } from "./tab-kind.ts";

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

/** The id of the tab this one was opened from, or `null`; that tab may be gone. */
export function openerOf(tab: KindTab): string | null {
  return kindOf(tab).opener(tab.kindData);
}

/** Whether tabs of its kind are opened from another one, which may be unknown by now (`openerOf`). */
export function isOpenedFromTab(tab: KindTab): boolean {
  return kindOf(tab).openedFromTab;
}

/** The keys that mean something else while the tab is active: chord to command id. */
export function tabKeys(
  tab: KindTab,
  chordsOf: (commandId: string) => readonly string[],
): ReadonlyMap<string, string> {
  return kindOf(tab).keys(chordsOf);
}

/** The command that leaves the tab (Back), or `null`. */
export function leaveCommand(tab: KindTab): string | null {
  return kindOf(tab).leaveCommand;
}

/** What a copy of the tab in the other panel starts with. */
export function copiedKind(tab: KindTab): KindTab {
  return { kindId: tab.kindId, kindData: kindOf(tab).copy(tab.kindData) };
}

/** Whether the tab may have a window of its own. */
export function isDetachable(tab: KindTab): boolean {
  return kindOf(tab).detached !== null;
}

/** The tab after its own window reported what it shows; `null` when the report does not fit the tab. */
export function mergedKind(tab: KindTab, reported: KindTab): KindTab | null {
  const { detached } = kindOf(tab);
  if (detached === null || reported.kindId !== tab.kindId) return null;
  return { kindId: tab.kindId, kindData: detached.merge(tab.kindData, reported.kindData) };
}

/** The tab for another window: as it is stored, with what matters only while the app runs. */
export function kindForWindow(tab: KindTab, placeOf: (tabId: string) => TabPlace | null): StoredKind {
  const stored = encodeKind(tab, placeOf);
  const extra = kindOf(tab).detached?.extra?.encode(tab.kindData);
  return extra === undefined || !isRecord(stored.data)
    ? stored
    : { ...stored, data: { ...stored.data, ...extra } };
}

/** Reads {@link kindForWindow} back. */
export function kindFromWindow(sent: Record<string, unknown>, context: DecodeContext): KindTab | undefined {
  const tab = decodeKind(sent, context);
  const extra = tab === undefined ? undefined : kindOf(tab).detached?.extra;
  if (tab === undefined || extra === undefined || !isRecord(sent.data)) return tab;
  return { kindId: tab.kindId, kindData: extra.decode(tab.kindData, sent.data) };
}

/** What the tab's kind keeps of it in the stored workspace. */
export interface StoredKind {
  readonly kind: string;
  /** The version of `data`, counted by the kind (`TabDataCodec`). */
  readonly dataVersion: number;
  readonly data: unknown;
}

export function encodeKind(tab: KindTab, placeOf: (tabId: string) => TabPlace | null): StoredKind {
  const { codec } = kindOf(tab);
  return { kind: tab.kindId, dataVersion: codec.version, data: codec.encode(tab.kindData, placeOf) };
}

/** Reads {@link StoredKind} back; `undefined`: a kind this version does not have, or damaged data. */
export function decodeKind(stored: Record<string, unknown>, context: DecodeContext): KindTab | undefined {
  if (typeof stored.kind !== "string") return undefined;
  const kindData = TAB_KINDS.get(stored.kind)?.codec.decode(stored.dataVersion, stored.data, context);
  return kindData === undefined ? undefined : { kindId: stored.kind, kindData };
}
