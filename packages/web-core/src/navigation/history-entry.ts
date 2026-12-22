/**
 * What fdash keeps with each entry of the browser's session history (`history.state`). It is
 * stored data the browser hands back after a reload, so it is read defensively: anything that is
 * not exactly this shape reads as "not ours".
 */
import { VfsPathSchema } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/workspace-state.ts";

/** A folder change of one tab: the unit the browser's Back undoes and Forward redoes. */
export interface FolderNavigation {
  /** The page load that made it; tab ids of another load name other tabs (after a reload). */
  readonly loadId: string;
  readonly tabId: string;
  readonly from: TabLocation;
  readonly to: TabLocation;
}

export interface HistoryEntry {
  /** Position in the session history, counted from the entry the app first started on. */
  readonly index: number;
  /** The folder change this entry stands for; absent on the first entry and on back entries. */
  readonly navigation?: FolderNavigation;
  /** Set on an entry that only lets Back close something (selection mode, a dialog): its id. */
  readonly backEntry?: string;
  /** The folder the entry's address names, so a reload needs no lookup. */
  readonly shown?: TabLocation;
}

const KEY = "fdash";

/** The value stored as `history.state` for an entry. */
export function encodeHistoryEntry(entry: HistoryEntry): unknown {
  return { [KEY]: entry };
}

/** The entry stored in `state`, or `undefined` when the state is not one fdash wrote. */
export function decodeHistoryEntry(state: unknown): HistoryEntry | undefined {
  const raw = field(state, KEY);
  const index = field(raw, "index");
  if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) return undefined;
  const navigation = decodeNavigation(field(raw, "navigation"));
  const backEntry = field(raw, "backEntry");
  const shown = decodeLocation(field(raw, "shown"));
  return {
    index,
    ...(navigation === undefined ? {} : { navigation }),
    ...(typeof backEntry === "string" ? { backEntry } : {}),
    ...(shown === undefined ? {} : { shown }),
  };
}

function decodeNavigation(raw: unknown): FolderNavigation | undefined {
  const loadId = field(raw, "loadId");
  const tabId = field(raw, "tabId");
  const from = decodeLocation(field(raw, "from"));
  const to = decodeLocation(field(raw, "to"));
  if (typeof loadId !== "string" || typeof tabId !== "string" || from === undefined || to === undefined) {
    return undefined;
  }
  return { loadId, tabId, from, to };
}

function decodeLocation(raw: unknown): TabLocation | undefined {
  if (raw === null) return null;
  const parsed = VfsPathSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}
