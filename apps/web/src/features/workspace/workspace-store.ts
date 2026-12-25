import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type KindTab,
  restoreWorkspace,
  type TabDefaults,
  type WorkspaceAction,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash-app/web-core";
import { useSyncExternalStore } from "react";

const PANEL_IDS = ["left", "right"] as const;

/**
 * Holds the workspace model (web-core) for React: one state, changed only through
 * `workspaceReducer`, so commands, keys and clicks all go the same way (principle 8).
 */
export class WorkspaceStore {
  #state: WorkspaceState;
  readonly #listeners = new Set<() => void>();
  #nextId = 0;
  /**
   * The user's tab defaults the tabs follow (`useTabDefaultsSync` moves them on); a restored
   * workspace starts with the defaults it was stored with.
   */
  tabDefaults: TabDefaults = DEFAULT_TAB_DEFAULTS;
  /** Windows whose tabs the restored workspace took back; those still open are told to close. */
  returnedWindows: readonly string[] = [];

  constructor(initial?: WorkspaceState) {
    this.#state =
      initial ??
      createWorkspace({ panels: PANEL_IDS, tabs: [this.newTabId(), this.newTabId()] }, DEFAULT_TAB_DEFAULTS);
  }

  /**
   * A store with the workspace stored on this device (`WorkspaceLayoutStore`), or a fresh one when
   * nothing usable is stored. Restoring creates no navigation entries: the navigation controller
   * starts from this state.
   */
  static restored(stored: unknown): WorkspaceStore {
    const store = new WorkspaceStore();
    const restored = restoreWorkspace(stored, { panels: PANEL_IDS, newTabId: store.newTabId });
    if (restored !== undefined) {
      store.#state = restored.workspace;
      store.tabDefaults = restored.tabDefaults;
      store.returnedWindows = restored.returnedWindows;
    }
    return store;
  }

  /** A workspace for a window with one tab: shown in the first panel; nothing shows the others. */
  static withTab(kind: KindTab): WorkspaceStore {
    const store = new WorkspaceStore();
    store.dispatch({ type: "addTab", id: store.newTabId(), kind, slot: { panel: 0, index: 0 } });
    return store;
  }

  readonly getState = (): WorkspaceState => this.#state;

  readonly dispatch = (action: WorkspaceAction): void => {
    const next = workspaceReducer(this.#state, action);
    if (next === this.#state) return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Ids for new tabs, unique in this page. */
  readonly newTabId = (): string => {
    this.#nextId += 1;
    return `tab-${this.#nextId}`;
  };
}

export function useWorkspace(store: WorkspaceStore): WorkspaceState {
  return useSyncExternalStore(store.subscribe, store.getState);
}
