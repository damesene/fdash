import type { TabLuggage } from "@fdash-app/contracts";

/**
 * What a window has of a tab besides its data (ADR-0038, amendment of 2026-12-26): a running screen, jobs, scroll places. Both ends
 * of the hand-over have one.
 */
export interface TabCarrier {
  /**
   * Stops what runs in the tab, so that another window can go on with it. `undefined`: its plugin has not answered everything, and
   * nothing has changed.
   */
  pack(tabId: string): Promise<TabLuggage | undefined>;
  /** The other window did not take the tab: it goes on here. */
  stay(tabId: string): void;
  /** The other window has it. */
  release(tabId: string): void;
  /** The tab came from another window, and is not drawn yet. */
  receive(tabId: string, luggage: TabLuggage): void;
}

export const NO_LUGGAGE: TabLuggage = { places: [], jobs: [] };
