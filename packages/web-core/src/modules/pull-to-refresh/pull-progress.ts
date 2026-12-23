/**
 * The pull-to-refresh indicator (brief 11.7 item 10): where the spinner is and how far it has
 * turned while the finger pulls the list down. Pure maths; the app renders the result.
 */
import { PULL_TO_REFRESH_PX } from "../../gestures/gesture-constants.ts";
import { type GestureState, pullState } from "../../gestures/gesture-tracker.ts";

/** The spinner turns this far while the pull reaches the threshold, then stops. */
export const PULL_ROTATION_DEG = 270;

/** The farthest the spinner slides down, however far the finger goes. */
export const PULL_MAX_OFFSET_PX = PULL_TO_REFRESH_PX * 1.5;

/** Past the threshold the spinner follows the finger at this fraction of its movement. */
const PAST_THRESHOLD_RESISTANCE = 1 / 3;

export interface PullProgress {
  /** How far the spinner has slid down, in CSS pixels. */
  readonly offset: number;
  /** 0 at the start of the pull, 1 at the threshold and beyond. */
  readonly progress: number;
  /** How far the spinner has turned, in degrees; it stops at {@link PULL_ROTATION_DEG}. */
  readonly rotation: number;
  /** Releasing now refreshes the list. */
  readonly armed: boolean;
}

/** The indicator for a pull of `distance` px (finger movement down since the pull began). */
export function pullProgressAt(distance: number): PullProgress | null {
  if (distance <= 0) return null;
  const progress = Math.min(distance / PULL_TO_REFRESH_PX, 1);
  const beyond = Math.max(distance - PULL_TO_REFRESH_PX, 0);
  const offset = Math.min(
    Math.min(distance, PULL_TO_REFRESH_PX) + beyond * PAST_THRESHOLD_RESISTANCE,
    PULL_MAX_OFFSET_PX,
  );
  return { offset, progress, rotation: progress * PULL_ROTATION_DEG, armed: distance >= PULL_TO_REFRESH_PX };
}

/** The indicator for a gesture, or `null` when it is not a pull to refresh. */
export function pullProgress(state: GestureState): PullProgress | null {
  return pullState(state) === "none" ? null : pullProgressAt(state.dy);
}

/** Where the spinner rests while the refresh runs. */
export const PULL_REFRESHING_OFFSET_PX = PULL_TO_REFRESH_PX * 0.75;

/** What the pull indicator draws: the phase, how far down it is and how far it has turned. */
export interface PullIndicatorState {
  readonly phase: "idle" | "pulling" | "armed" | "refreshing";
  readonly offset: number;
  readonly rotation: number;
}

/**
 * The indicator for the finger's pull (`null`: none) and a refresh that may be running. A running
 * refresh wins: the spinner rests and spins until it ends, then slides away (idle).
 */
export function pullIndicator(
  pull: PullProgress | null,
  refreshing: boolean,
  /**
   * The turn when the finger let go: the refresh spin goes on from it, and a pull let go below the
   * threshold slides back keeping it, so nothing jumps (owner 2026-12-22).
   */
  releasedRotation = 0,
): PullIndicatorState {
  if (refreshing)
    return { phase: "refreshing", offset: PULL_REFRESHING_OFFSET_PX, rotation: releasedRotation };
  if (pull === null) return { phase: "idle", offset: 0, rotation: releasedRotation };
  return { phase: pull.armed ? "armed" : "pulling", offset: pull.offset, rotation: pull.rotation };
}
