/**
 * Spring-loaded tabs (owner decision 2026-12-21, brief 11.5): a finger dragging items that rests
 * on another tab of the tab strip for `SPRING_LOAD_MS` switches to that tab, and the drag goes on
 * in its list. A pure state machine: the drag layer feeds it what is under the finger and the time
 * (`Platform.now`) on every move, and again at `wakeAt` when the finger rests.
 */
import { SPRING_LOAD_MS } from "../gestures/gesture-constants.ts";
import type { DropTarget } from "./drag-drop.ts";
import type { DragPointer } from "./drop-verdict.ts";

export interface SpringLoad {
  /** The tab under the finger, `null` when the finger is on no tab. */
  readonly tabId: string | null;
  /** When the finger came onto that tab. */
  readonly since: number;
  /** The tab opened already (or was shown when the finger came): nothing more until it leaves. */
  readonly done: boolean;
}

export const IDLE_SPRING_LOAD: SpringLoad = { tabId: null, since: 0, done: true };

export interface SpringLoadInput {
  readonly target: DropTarget | null;
  readonly pointer: DragPointer;
  /** The tab shown now: resting on it opens nothing. */
  readonly shownTabId: string;
  readonly now: number;
}

export interface SpringLoadStep {
  readonly state: SpringLoad;
  /** The tab to switch to now; `null`: none. */
  readonly open: string | null;
  /** When to feed the machine again if nothing moves (the hold may end then); `null`: no need. */
  readonly wakeAt: number | null;
}

/**
 * The next step of the spring-loaded switch. Only a finger's drag springs tabs open (the mouse
 * drops on a tab header at once, desktop unchanged). Leaving the tab before the time restarts the
 * count on the next tab; a tab opens once per stay.
 */
export function springLoad(state: SpringLoad, input: SpringLoadInput): SpringLoadStep {
  const { target, now } = input;
  const tabId = input.pointer === "touch" && target?.kind === "tab" ? target.tabId : null;
  if (tabId !== state.tabId) {
    const done = tabId === null || tabId === input.shownTabId;
    return {
      state: { tabId, since: now, done },
      open: null,
      wakeAt: done ? null : now + SPRING_LOAD_MS,
    };
  }
  if (state.done || tabId === null) return { state, open: null, wakeAt: null };
  if (now - state.since >= SPRING_LOAD_MS)
    return { state: { ...state, done: true }, open: tabId, wakeAt: null };
  return { state, open: null, wakeAt: state.since + SPRING_LOAD_MS };
}
