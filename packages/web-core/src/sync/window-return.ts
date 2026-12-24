import type { WindowSignal } from "../ports/platform.ts";

/**
 * When the folders shown are loaded again because the user came back to fdash: other programs may
 * have changed them meanwhile. Pure state, fed with what the window reports and the time.
 *
 * - Coming back is the window getting the focus it had lost, or a hidden window (another tab in
 *   front, minimised) being shown again. A `focused` without a `blurred` before it is none.
 * - One return often reports both, and people switch back and forth quickly: a return within
 *   {@link RETURN_RELOAD_INTERVAL_MS} of the last reload does nothing.
 */
export interface WindowReturn {
  readonly blurred: boolean;
  readonly hidden: boolean;
  /** When a return last asked for a reload. */
  readonly reloadedAt: number | undefined;
}

/** Long enough for one return's signals and quick switching, too short to change a file elsewhere. */
export const RETURN_RELOAD_INTERVAL_MS = 1000;

export const INITIAL_WINDOW_RETURN: WindowReturn = { blurred: false, hidden: false, reloadedAt: undefined };

export function nextWindowReturn(
  state: WindowReturn,
  signal: WindowSignal,
  now: number,
): { readonly reload: boolean; readonly state: WindowReturn } {
  if (signal === "blurred") return { reload: false, state: { ...state, blurred: true } };
  if (signal === "hidden") return { reload: false, state: { ...state, hidden: true } };
  const returned = signal === "focused" ? state.blurred : state.hidden;
  const next = signal === "focused" ? { ...state, blurred: false } : { ...state, hidden: false };
  // A clock set back must not stop the reloads until it has caught up.
  const elapsed = state.reloadedAt === undefined ? undefined : now - state.reloadedAt;
  const tooSoon = elapsed !== undefined && elapsed >= 0 && elapsed < RETURN_RELOAD_INTERVAL_MS;
  if (!returned || tooSoon) return { reload: false, state: next };
  return { reload: true, state: { ...next, reloadedAt: now } };
}
