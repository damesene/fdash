/**
 * Shows a press (owner decision 2026-12-21: a tap must visibly answer, above all on a phone): while
 * a control is held (`data-pressed`, set by `press-marks.ts` for every control), a veil (`--fd-pressed-bg`) darkens or lightens whatever background it has, its
 * own colour included (a waiting or failed job keeps its tint). The veil is an inset shadow, so it
 * keeps the control's rounded corners and fades out after the release, which keeps a quick tap
 * visible; it appears at once on the press. Every `Button` and menu item carries it.
 */
export const PRESS_FEEDBACK =
  "transition-shadow duration-200 data-pressed:shadow-[inset_0_0_0_100vmax_var(--fd-pressed-bg)] data-pressed:duration-0";
