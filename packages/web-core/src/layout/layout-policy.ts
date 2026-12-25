/**
 * Layout and input policy (brief 11.3): two independent decisions, both overridable per device.
 * The layout switches with hysteresis, so a window resized around the breakpoint never flips back
 * and forth; the app feeds it the width available to the workspace and the layout shown now.
 */

export type Layout = "single" | "dual";
export type LayoutOverride = "auto" | Layout;

/** How the user points: a finger (`coarse`) or a mouse or pen (`fine`). */
export type InputMode = "coarse" | "fine";
export type InputOverride = "auto" | "touch" | "mouse";

/** The input when clauses assume while the context names none (a context built without the device). */
export const DEFAULT_INPUT: InputMode = "fine";

/** Width at which a first decision (no layout shown yet) picks the dual layout. */
export const DUAL_LAYOUT_MIN_WIDTH_PX = 900;
/** The dual layout switches to single only below this width. */
export const SINGLE_LAYOUT_BELOW_PX = 860;
/** The single layout switches back to dual only above this width. */
export const DUAL_LAYOUT_ABOVE_PX = 940;

export interface LayoutInput {
  /** Width in CSS pixels available to the workspace. */
  readonly availableWidth: number;
  readonly override: LayoutOverride;
  /** The layout shown now; `undefined` before the first decision. */
  readonly current?: Layout | undefined;
}

/**
 * `override ?? (availableWidth >= 900 ? "dual" : "single")` with hysteresis: once a layout is
 * shown, dual becomes single below 860 px and single becomes dual above 940 px; in between the
 * current layout stays.
 */
export function decideLayout(input: LayoutInput): Layout {
  if (input.override !== "auto") return input.override;
  const width = input.availableWidth;
  switch (input.current) {
    case undefined:
      return width >= DUAL_LAYOUT_MIN_WIDTH_PX ? "dual" : "single";
    case "dual":
      return width < SINGLE_LAYOUT_BELOW_PX ? "single" : "dual";
    case "single":
      return width > DUAL_LAYOUT_ABOVE_PX ? "dual" : "single";
  }
}

export interface InputPolicyInput {
  readonly override: InputOverride;
  /** Whether the primary pointer is coarse (`matchMedia("(pointer: coarse)")`, read by a port). */
  readonly coarsePointer: boolean;
}

/**
 * `override ?? (coarse pointer ? "coarse" : "fine")`. Individual interactions still look at each
 * pointer event's type, so touch and mouse both work on hybrid devices.
 */
export function decideInput(input: InputPolicyInput): InputMode {
  switch (input.override) {
    case "touch":
      return "coarse";
    case "mouse":
      return "fine";
    case "auto":
      return input.coarsePointer ? "coarse" : "fine";
  }
}

/**
 * Whether pages shown on this input need a touch layout: on coarse input a viewer that does not
 * declare one (`mobile: false`) is left out.
 */
export function needsTouchLayout(input: InputMode): boolean {
  return input === "coarse";
}

/** Whether a tab may move to a window of its own: phones and tablets show one window of an app. */
export function offersWindows(input: InputMode): boolean {
  return input === "fine";
}

/**
 * Whether the list's cursor is what the user looks at, so keys pressed outside the list may act on
 * it: not on coarse input, where a finger names the row and the cursor is hardly seen.
 */
export function cursorLeads(input: InputMode): boolean {
  return input === "fine";
}
