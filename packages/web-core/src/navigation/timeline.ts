/**
 * The navigation timeline (brief 11.12): which session history entries the app writes and what
 * the browser's Back and Forward do, as pure transitions. Every folder change of any tab is one
 * entry; Back undoes the newest change (that tab returns to the folder it came from and becomes
 * the active tab) and Forward redoes it. Back entries (selection mode, an open dialog) sit on top
 * and are used first, so Back closes them before it changes folders. Switching tabs or panels only
 * changes the current entry's address.
 *
 * One back entry has a fixed id ({@link LEAVE_ENTRY}): the active tab's, when Back leaves such a tab (a
 * viewer). There is at most one. A folder change of another tab goes under it, and after a reload it
 * is found again.
 *
 * The browser reports a move only after it happened (`popstate`) and only with the entry it
 * landed on, so each entry stores its position (`index`) and the change it stands for; moves the
 * app starts itself (removing a back entry, skipping one no longer wanted) are counted as
 * `pending`, and changes made meanwhile wait in `queue` until they arrived, so entries are never
 * written while the browser is still moving.
 */
import { sameLocation, type TabLocation } from "../workspace/workspace-state.ts";
import { addressOf } from "./folder-address.ts";
import { decodeHistoryEntry, type FolderNavigation, type HistoryEntry } from "./history-entry.ts";

/** The id of the back entry that leaves the active tab; the same in every page load. */
export const LEAVE_ENTRY = "leave";

interface BackEntryRecord {
  readonly id: string;
  readonly index: number;
  /**
   * Added without a click or key of the user. The browser's Back may then pass over the entry below it (Chrome
   * does, so that no page traps its user) and land further down: only this entry counts as used.
   */
  readonly unasked?: true;
}

type QueuedChange =
  | { readonly kind: "navigate"; readonly navigation: FolderNavigation; readonly shown: TabLocation }
  | { readonly kind: "pushBack"; readonly id: string; readonly unasked?: true }
  | { readonly kind: "removeBack"; readonly id: string };

export interface TimelineState {
  /** Index of the entry the browser shows. */
  readonly current: number;
  /** What that entry stores (kept when only its address changes). */
  readonly entry: HistoryEntry;
  /** That entry's address. */
  readonly address: string;
  /** Index of the newest entry of the history, `undefined` when unknown (after a reload). */
  readonly last: number | undefined;
  /** Folder changes by entry index, as far as this page has seen them. */
  readonly navigations: ReadonlyMap<number, FolderNavigation>;
  /** Back entries still wanted, oldest first; all of them lie at or below `current`. */
  readonly backEntries: readonly BackEntryRecord[];
  /** Moves the app started whose report has not arrived yet. */
  readonly pending: number;
  /** Changes waiting for those moves, oldest first. */
  readonly queue: readonly QueuedChange[];
}

/** What a transition asks of the environment and of the workspace, in this order. */
export type TimelineEffect =
  | { readonly kind: "push"; readonly address: string; readonly entry: HistoryEntry }
  | { readonly kind: "replace"; readonly address: string; readonly entry: HistoryEntry }
  | { readonly kind: "go"; readonly delta: number }
  /** A back entry was used: run its handler (end selection mode, close the dialog). */
  | { readonly kind: "runBack"; readonly id: string }
  /** Back over a folder change: return its tab to `from` (`replayActions`). */
  | { readonly kind: "undo"; readonly navigation: FolderNavigation }
  /** Forward over a folder change: show `to` in its tab again. */
  | { readonly kind: "redo"; readonly navigation: FolderNavigation };

export interface TimelineStep {
  readonly state: TimelineState;
  readonly effects: readonly TimelineEffect[];
}

/**
 * The timeline of a page that starts on `current`. An entry fdash wrote before a reload keeps its
 * position and change; any other entry becomes position 0 and is marked as fdash's.
 */
export function startTimeline(current: { readonly address: string; readonly state: unknown }): TimelineStep {
  const stored = decodeHistoryEntry(current.state);
  const entry: HistoryEntry = stored ?? { index: 0 };
  const state: TimelineState = {
    current: entry.index,
    entry,
    address: current.address,
    // A reload keeps the entries forward of the current one; a new page has none.
    last: stored === undefined ? entry.index : undefined,
    navigations: entry.navigation === undefined ? new Map() : new Map([[entry.index, entry.navigation]]),
    backEntries: [],
    pending: 0,
    queue: [],
  };
  return {
    state,
    effects: stored === undefined ? [{ kind: "replace", address: current.address, entry }] : [],
  };
}

/** The active tab shows `shown`: the current entry's address names it (no new entry). */
export function showFolder(state: TimelineState, shown: TabLocation): TimelineStep {
  const address = addressOf(shown);
  const same =
    address === state.address && state.entry.shown !== undefined && sameLocation(state.entry.shown, shown);
  if (state.pending > 0 || same) return { state, effects: [] };
  const entry = { ...state.entry, shown };
  return { state: { ...state, entry, address }, effects: [{ kind: "replace", address, entry }] };
}

/**
 * A tab changed its folder (not by Back or Forward): a new entry, after which the active tab shows
 * `shown`. Back entries still wanted end here: a folder change leaves selection mode and closes
 * the dialog it came from; the newest one's entry is reused, so none stays behind. Only
 * {@link LEAVE_ENTRY} is added again on top: the shown tab is still the one Back leaves.
 */
export function recordNavigation(
  state: TimelineState,
  navigation: FolderNavigation,
  shown: TabLocation,
): TimelineStep {
  if (state.pending > 0) return queued(state, { kind: "navigate", navigation, shown });
  const reuse = state.backEntries.at(-1)?.index === state.current;
  const index = reuse ? state.current : state.current + 1;
  const entry: HistoryEntry = { index, navigation, shown };
  const address = addressOf(shown);
  const navigations = new Map([...state.navigations].filter(([at]) => at < index));
  navigations.set(index, navigation);
  const changed: TimelineStep = {
    state: { ...state, current: index, last: index, entry, address, navigations, backEntries: [] },
    effects: [{ kind: reuse ? "replace" : "push", address, entry }],
  };
  if (!state.backEntries.some((record) => record.id === LEAVE_ENTRY)) return changed;
  const held = pushBackEntry(changed.state, LEAVE_ENTRY);
  return { state: held.state, effects: [...changed.effects, ...held.effects] };
}

/**
 * Adds a back entry `id` on top: Back then uses it instead of changing folders. One that is there
 * already stays, and one the browser still shows from before a reload is taken over; neither adds
 * a second entry. `unasked`: no click or key of the user is behind it ({@link BackEntryRecord}).
 */
export function pushBackEntry(state: TimelineState, id: string, unasked = false): TimelineStep {
  const mark = unasked ? { unasked: true as const } : {};
  if (state.pending > 0) return queued(state, { kind: "pushBack", id, ...mark });
  if (state.backEntries.some((record) => record.id === id)) return { state, effects: [] };
  if (state.entry.backEntry === id) {
    const backEntries = [...state.backEntries, { id, index: state.current, ...mark }];
    return { state: { ...state, backEntries }, effects: [] };
  }
  const index = state.current + 1;
  const entry: HistoryEntry = {
    index,
    backEntry: id,
    ...(state.entry.shown === undefined ? {} : { shown: state.entry.shown }),
  };
  const navigations = new Map([...state.navigations].filter(([at]) => at < index));
  return {
    state: {
      ...state,
      current: index,
      last: index,
      entry,
      navigations,
      backEntries: [...state.backEntries, { id, index, ...mark }],
    },
    effects: [{ kind: "push", address: state.address, entry }],
  };
}

/**
 * Back entry `id` is no longer wanted (selection mode ended, the dialog closed another way). The
 * newest one is gone back over, so the history keeps no stray entry; an older one stays in the
 * history and Back or Forward skips it when it reaches it.
 */
export function removeBackEntry(state: TimelineState, id: string): TimelineStep {
  if (state.pending > 0) {
    const waiting = state.queue.some((change) => change.kind === "pushBack" && change.id === id);
    if (!waiting) return queued(state, { kind: "removeBack", id });
    const queue = state.queue.filter((change) => !(change.kind === "pushBack" && change.id === id));
    return { state: { ...state, queue }, effects: [] };
  }
  const record = state.backEntries.find((candidate) => candidate.id === id);
  if (record === undefined) return { state, effects: [] };
  const backEntries = state.backEntries.filter((candidate) => candidate !== record);
  if (record.index !== state.current) return { state: { ...state, backEntries }, effects: [] };
  return { state: { ...state, backEntries, pending: 1 }, effects: [{ kind: "go", delta: -1 }] };
}

/**
 * The browser shows another entry (`popstate`). Going back uses the back entries passed (their
 * handlers run, newest first) and undoes the folder changes passed, newest first; going forward
 * redoes them, oldest first. An entry that is a back entry no longer wanted is skipped in the same
 * direction (or, as the newest entry, turned back from), so one press is one visible step. The same when
 * the browser passed over entries below one the app added unasked.
 */
export function popped(
  state: TimelineState,
  landed: { readonly address: string; readonly state: unknown },
): TimelineStep {
  const pending = Math.max(0, state.pending - 1);
  const entry = decodeHistoryEntry(landed.state);
  if (entry === undefined) {
    // Not an entry of fdash (the user changed the fragment): stay where the timeline is.
    return settle({ ...state, address: landed.address, pending }, []);
  }
  const from = state.current;
  const to = entry.index;
  const top = state.backEntries.at(-1);
  if (top?.unasked === true && top.index === from && to < from - 1) {
    // The entries passed over were not meant: only the back entry is used, and the browser goes back up.
    const below = from - 1;
    const backEntries = state.backEntries.slice(0, -1);
    return {
      state: { ...state, current: below, backEntries, pending: pending + 1 },
      effects: [
        { kind: "runBack", id: top.id },
        { kind: "go", delta: below - to },
      ],
    };
  }
  const navigations = new Map(state.navigations);
  if (entry.navigation !== undefined) navigations.set(to, entry.navigation);
  const effects: TimelineEffect[] = [];
  let backEntries = state.backEntries;
  if (to < from) {
    const used = backEntries.filter((record) => record.index > to);
    for (const record of used.reverse()) effects.push({ kind: "runBack", id: record.id });
    backEntries = backEntries.filter((record) => record.index <= to);
    for (let index = from; index > to; index -= 1) {
      const navigation = navigations.get(index);
      if (navigation !== undefined) effects.push({ kind: "undo", navigation });
    }
  } else {
    for (let index = from + 1; index <= to; index += 1) {
      const navigation = navigations.get(index);
      if (navigation !== undefined) effects.push({ kind: "redo", navigation });
    }
  }
  let next: TimelineState = {
    ...state,
    current: to,
    last: state.last === undefined ? undefined : Math.max(state.last, to),
    entry,
    address: landed.address,
    navigations,
    backEntries,
    pending,
  };
  // By its place too: a leave entry that a folder change went over has the id of the one in use.
  const unwanted =
    entry.backEntry !== undefined &&
    !backEntries.some((record) => record.id === entry.backEntry && record.index === to);
  if (unwanted && to !== from) {
    // Forward onto the newest entry turns back instead. Forward past an end of unknown length
    // may move nowhere and report nothing, so only moves known to happen are counted.
    const delta = to < from || (next.last !== undefined && to >= next.last) ? -1 : 1;
    if (delta === -1) next = { ...next, pending: next.pending + 1 };
    effects.push({ kind: "go", delta });
  }
  return settle(next, effects);
}

/** Once no move is pending, applies the changes that waited for it. */
function settle(state: TimelineState, effects: TimelineEffect[]): TimelineStep {
  if (state.pending > 0 || state.queue.length === 0) return { state, effects };
  let next: TimelineState = { ...state, queue: [] };
  const all = [...effects];
  for (const change of state.queue) {
    const step =
      change.kind === "navigate"
        ? recordNavigation(next, change.navigation, change.shown)
        : change.kind === "pushBack"
          ? pushBackEntry(next, change.id, change.unasked)
          : removeBackEntry(next, change.id);
    next = step.state;
    all.push(...step.effects);
  }
  return { state: next, effects: all };
}

function queued(state: TimelineState, change: QueuedChange): TimelineStep {
  return { state: { ...state, queue: [...state.queue, change] }, effects: [] };
}
