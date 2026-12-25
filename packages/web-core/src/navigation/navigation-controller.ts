/**
 * Connects the navigation timeline (pure, `timeline.ts`) to the environment's history
 * (`NavigationHistory` port) and to the workspace: records folder changes, keeps the address on
 * the active tab's folder, replays Back and Forward, and opens the folder of the address the page
 * was loaded with (a reload, a shared link). It is also the only source of back entries, so
 * selection mode, dialogs and folders share one history (brief 11.12).
 *
 * A tab that Back leaves (`leaveCommand` of its kind: a viewer) has the timeline's one leave entry
 * while it is the active tab. The entry is added when the user makes such a tab the active one, never
 * at the start: browsers may pass over entries a page added without a user's action. Back itself adds
 * one only when it closed a tab and shows such a tab now, so that viewers opened from each other close one
 * by one; it never does after a locked one, which stays open: two would hand Back to each other forever.
 * For such an entry the browser may pass over the one below it too; the timeline then goes back up.
 */
import { ROOTS_TEXT } from "@fdash-app/contracts";
import { navigateIn } from "../commands/navigation.ts";
import { openFolderTab, type TabMoveNote } from "../commands/tab-place.ts";
import type { NavigationHistory, NavigationHistoryEntry } from "../ports/navigation-history.ts";
import { leaveCommand } from "../tab-kinds/tab-questions.ts";
import {
  activeTab,
  findTab,
  folderOf,
  sameLocation,
  type TabDefaults,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { addressNamesFolder, addressOf, pathTextOfAddress } from "./folder-address.ts";
import { encodeHistoryEntry } from "./history-entry.ts";
import { folderChanges, replayActions } from "./replay.ts";
import {
  LEAVE_ENTRY,
  popped,
  pushBackEntry,
  recordNavigation,
  removeBackEntry,
  showFolder,
  startTimeline,
  type TimelineEffect,
  type TimelineState,
  type TimelineStep,
} from "./timeline.ts";

/** The workspace store as the controller uses it. */
export interface WorkspaceAccess {
  getState(): WorkspaceState;
  dispatch(action: WorkspaceAction): void;
  subscribe(listener: () => void): () => void;
  newTabId(): string;
  /** View options of a new tab (the user's settings). */
  readonly tabDefaults: TabDefaults;
}

/** Adds entries that let the environment's Back close something before it changes folders. */
export interface BackEntries {
  /**
   * Back runs `onBack` once instead of changing folders. The returned function removes the entry
   * when it is no longer needed, without running `onBack`; it does nothing once the entry was used.
   */
  pushBackEntry(onBack: () => void): () => void;
}

/** What the address the page was loaded with names: a folder, or why it cannot be shown. */
export type AddressResolution =
  { readonly ok: true; readonly location: TabLocation } | { readonly ok: false; readonly error: unknown };

export interface NavigationControllerOptions {
  readonly history: NavigationHistory;
  readonly workspace: WorkspaceAccess;
  /** Parses a path text (the core does) and tells whether it is a folder. */
  readonly resolve: (text: string) => Promise<AddressResolution>;
}

export class NavigationController implements BackEntries {
  readonly #history: NavigationHistory;
  readonly #workspace: WorkspaceAccess;
  readonly #resolve: NavigationControllerOptions["resolve"];
  #timeline: TimelineState | undefined;
  #previous: WorkspaceState;
  #replaying = false;
  #opened = false;
  /** While the loaded address is being resolved, the address is left as it is. */
  #resolving = false;
  #moved = false;
  #nextBackId = 1;
  /** The active tab has the leave entry. */
  #leaves = false;
  #runLeave: (commandId: string) => void = () => undefined;
  #noteTabMove: (note: TabMoveNote) => void = () => undefined;
  readonly #backHandlers = new Map<string, () => void>();

  constructor(options: NavigationControllerOptions) {
    this.#history = options.history;
    this.#workspace = options.workspace;
    this.#resolve = options.resolve;
    this.#previous = options.workspace.getState();
  }

  /**
   * Starts following the workspace and the history; the first start also opens the loaded
   * address's folder in the active panel (`onUnresolved` hears why it could not). `runLeave` runs
   * the command that leaves the active tab (Back); `noteTabMove` tells the user that a full panel took
   * no tab for a folder. Returns a function that stops following.
   */
  start(
    onUnresolved: (error: unknown) => void,
    runLeave: (commandId: string) => void,
    noteTabMove: (note: TabMoveNote) => void,
  ): () => void {
    this.#runLeave = runLeave;
    this.#noteTabMove = noteTabMove;
    this.#state();
    if (!this.#opened) {
      this.#opened = true;
      this.#openLoadedAddress(onUnresolved);
    }
    this.#previous = this.#workspace.getState();
    const stopWorkspace = this.#workspace.subscribe(this.#changed);
    const stopHistory = this.#history.onPop(this.#popped);
    // After a reload the browser may still show the entry of the viewer that is open.
    if (this.#state().entry.backEntry === LEAVE_ENTRY) this.#holdLeave(true);
    this.#showActiveFolder();
    return () => {
      stopWorkspace();
      stopHistory();
    };
  }

  readonly pushBackEntry = (onBack: () => void): (() => void) => {
    const id = `${this.#history.loadId}:${this.#nextBackId}`;
    this.#nextBackId += 1;
    this.#backHandlers.set(id, onBack);
    this.#step(pushBackEntry(this.#state(), id));
    return () => {
      if (this.#backHandlers.delete(id)) this.#step(removeBackEntry(this.#state(), id));
    };
  };

  #state(): TimelineState {
    if (this.#timeline === undefined) {
      const step = startTimeline(this.#history.current());
      this.#timeline = step.state;
      this.#run(step.effects);
    }
    return this.#timeline;
  }

  #openLoadedAddress(onUnresolved: (error: unknown) => void): void {
    const { address } = this.#history.current();
    const text = pathTextOfAddress(address);
    // An address that names no folder (`/`) keeps the workspace as restored; one that is not valid
    // too. `?path=/` names the roots overview explicitly.
    if (text === undefined || !addressNamesFolder(address)) return;
    if (text === ROOTS_TEXT) {
      this.#open(null);
      return;
    }
    const shown = this.#state().entry.shown;
    if (shown !== undefined && addressOf(shown) === address) {
      this.#open(shown);
      return;
    }
    this.#resolving = true;
    // Settled also when the request itself fails, so the address follows the folder again.
    const settle = (result: AddressResolution) => {
      this.#resolving = false;
      // The user went somewhere else meanwhile: that wins.
      if (!this.#moved) {
        if (result.ok) this.#open(result.location);
        else onUnresolved(result.error);
      }
      this.#showActiveFolder();
    };
    void this.#resolve(text).then(settle, (error: unknown) => settle({ ok: false, error }));
  }

  /**
   * Shows `location` in the active panel without a new entry (the entry is already there). A
   * workspace restored after a reload often shows it already: then nothing changes (a locked tab
   * would otherwise open a copy of itself on every reload).
   */
  #open(location: TabLocation): void {
    this.#replay(() => {
      const workspace = this.#workspace;
      const state = workspace.getState();
      if (sameLocation(folderOf(activeTab(state)), location)) return;
      navigateIn(
        {
          workspace: state,
          dispatch: (action) => workspace.dispatch(action),
          newTabId: workspace.newTabId,
          tabDefaults: workspace.tabDefaults,
          noteTabMove: this.#noteTabMove,
        },
        state.activePanel,
        location,
        null,
        { freshTrail: true },
      );
    });
  }

  readonly #changed = (): void => {
    const next = this.#workspace.getState();
    const before = this.#previous;
    this.#previous = next;
    if (this.#replaying) return;
    this.#dropLeave();
    for (const navigation of folderChanges(before, next, this.#history.loadId)) {
      this.#moved = true;
      this.#step(recordNavigation(this.#state(), navigation, folderOf(activeTab(next))));
    }
    if (activeTab(before).id !== activeTab(next).id) this.#holdLeave(false);
    this.#showActiveFolder();
  };

  /** Adds the leave entry for an active tab that Back leaves; `unasked`: without a click or key of the user. */
  #holdLeave(unasked: boolean): void {
    if (this.#leaves || leaveCommand(activeTab(this.#workspace.getState())) === null) return;
    this.#leaves = true;
    this.#step(pushBackEntry(this.#state(), LEAVE_ENTRY, unasked));
  }

  /** Takes the leave entry away once the active tab is one Back does not leave. */
  #dropLeave(): void {
    if (!this.#leaves || leaveCommand(activeTab(this.#workspace.getState())) !== null) return;
    this.#leaves = false;
    this.#step(removeBackEntry(this.#state(), LEAVE_ENTRY));
  }

  /** Back used the leave entry. */
  #leave(): void {
    this.#leaves = false;
    const tab = activeTab(this.#workspace.getState());
    const command = leaveCommand(tab);
    if (command === null) return;
    this.#replay(() => this.#runLeave(command));
    if (findTab(this.#workspace.getState(), tab.id) === undefined) this.#holdLeave(true);
  }

  readonly #popped = (entry: NavigationHistoryEntry): void => {
    this.#step(popped(this.#state(), entry));
    this.#dropLeave();
    this.#showActiveFolder();
  };

  #showActiveFolder(): void {
    if (this.#resolving) return;
    this.#step(showFolder(this.#state(), folderOf(activeTab(this.#workspace.getState()))));
  }

  #step(step: TimelineStep): void {
    this.#timeline = step.state;
    this.#run(step.effects);
  }

  #run(effects: readonly TimelineEffect[]): void {
    for (const effect of effects) {
      switch (effect.kind) {
        case "push":
          this.#history.push(effect.address, encodeHistoryEntry(effect.entry));
          break;
        case "replace":
          this.#history.replace(effect.address, encodeHistoryEntry(effect.entry));
          break;
        case "go":
          this.#history.go(effect.delta);
          break;
        case "runBack": {
          if (effect.id === LEAVE_ENTRY) {
            this.#leave();
            break;
          }
          const handler = this.#backHandlers.get(effect.id);
          this.#backHandlers.delete(effect.id);
          if (handler !== undefined) this.#replay(handler);
          break;
        }
        case "undo":
        case "redo":
          this.#replay(() => {
            const { newTabId, tabDefaults } = this.#workspace;
            const context = { loadId: this.#history.loadId, newTabId, tabDefaults };
            const state = this.#workspace.getState();
            for (const action of replayActions(state, effect.navigation, effect.kind, context)) {
              const dispatch = (each: WorkspaceAction) => this.#workspace.dispatch(each);
              const opening = { workspace: state, dispatch, noteTabMove: this.#noteTabMove };
              if (action.type === "openTab") openFolderTab(opening, action);
              else dispatch(action);
            }
          });
          break;
      }
    }
  }

  /** Runs `change` without recording the folder changes it makes. */
  #replay(change: () => void): void {
    const outer = this.#replaying;
    this.#replaying = true;
    try {
      change();
    } finally {
      this.#replaying = outer;
      this.#previous = this.#workspace.getState();
    }
  }
}
