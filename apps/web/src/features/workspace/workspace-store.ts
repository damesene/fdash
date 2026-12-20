import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash/web-core";
import { useSyncExternalStore } from "react";

/**
 * Holds the workspace model (web-core) for React: one state, changed only through
 * `workspaceReducer`, so commands, keys and clicks all go the same way (principle 8).
 */
export class WorkspaceStore {
  #state: WorkspaceState;
  readonly #listeners = new Set<() => void>();
  #nextId = 0;

  constructor(initial?: WorkspaceState) {
    this.#state =
      initial ??
      createWorkspace(
        { panels: ["left", "right"], tabs: [this.newTabId(), this.newTabId()] },
        DEFAULT_TAB_DEFAULTS,
      );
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
