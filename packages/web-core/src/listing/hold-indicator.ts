/**
 * The feedback while the right button is held on a row (owner request 2026-12-21): a small ring at
 * the pointer fills over the hold, and when it is full the pointer policy opens the context menu
 * there (`holdTick`). Pure: the app asks at the times it chooses (its timers, any event), with the
 * same clock as the events' `time`.
 *
 * The ring shows only after {@link HOLD_INDICATOR_DELAY_MS}, so a quick right click never flashes
 * it, and then fills from empty to full over the rest of {@link RIGHT_HOLD_MENU_MS}. It goes as
 * soon as the press can no longer open the menu: released, moved beyond the slop (a right drag
 * painting marks), or the menu opened. Only the Total Commander mode holds a press; the Standard
 * mode opens the menu on the release and shows no ring.
 */
import { HOLD_INDICATOR_DELAY_MS, RIGHT_HOLD_MENU_MS } from "../gestures/gesture-constants.ts";
import type { PointerState } from "./pointer-policy.ts";

/** The ring at the pointer: where, how full it is now and how long it takes to fill. */
export interface HoldIndicator {
  /** The press, in CSS pixels from the viewport's left and top edges. */
  readonly x: number;
  readonly y: number;
  /** How full the ring is at the time asked, from 0 to 1. */
  readonly progress: number;
  /** Milliseconds until the ring is full and the menu opens. */
  readonly remainingMs: number;
}

/** Whether a held right button may still open the menu (the ring may show). */
export function holdPending(state: PointerState): boolean {
  const { right } = state;
  return right !== null && !right.moved && !right.menuShown;
}

/** The ring at `time`, or `null` while there is none (no hold, not yet, or no longer). */
export function holdIndicator(state: PointerState, time: number): HoldIndicator | null {
  const { right } = state;
  if (right === null || !holdPending(state)) return null;
  const elapsed = time - right.time;
  if (elapsed < HOLD_INDICATOR_DELAY_MS || elapsed >= RIGHT_HOLD_MENU_MS) return null;
  return {
    x: right.x,
    y: right.y,
    progress: (elapsed - HOLD_INDICATOR_DELAY_MS) / (RIGHT_HOLD_MENU_MS - HOLD_INDICATOR_DELAY_MS),
    remainingMs: RIGHT_HOLD_MENU_MS - elapsed,
  };
}
