import type { ErrorBody } from "@fdash-app/contracts";
import type { ScreenView } from "./screen-view.ts";

/** Where a screen is on its way. */
export type ScreenPhase =
  /** Before the first drawing, or on the way back after its process ended: what was drawn stays, but nothing reaches the plugin. */
  | { readonly kind: "opening" }
  | { readonly kind: "open" }
  /** On its way to another window, or here from one: what was drawn stays, and nobody can use it. */
  | { readonly kind: "moving" }
  /** It could not go on. `mayBeginAnew`: it had saved a state, which may be what is wrong. */
  | { readonly kind: "ended"; readonly error: ErrorBody | undefined; readonly mayBeginAnew: boolean };

export interface ScreenSnapshot {
  readonly phase: ScreenPhase;
  /** The last drawing; `undefined` before the first. */
  readonly view: ScreenView | undefined;
}
