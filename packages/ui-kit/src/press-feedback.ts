/**
 * Shows a press (owner decision 2026-12-21: a tap must visibly answer, above all on a phone): while
 * a control is held (`data-pressed`, set by `press-marks.ts` for every control), a veil (`--fd-pressed-bg`) darkens or lightens whatever background it has, its
 * own colour included (a waiting or failed job keeps its tint). The veil is an inset shadow, so it
 * keeps the control's rounded corners and fades out after the release, which keeps a quick tap
 * visible; it appears at once on the press. Every `Button` and menu item carries it.
 */
export const PRESS_FEEDBACK =
  "transition-shadow duration-200 motion-reduce:transition-none data-pressed:shadow-[inset_0_0_0_100vmax_var(--fd-pressed-bg)] data-pressed:duration-0";

/**
 * The press veil of a tab, whose visible shape its frame draws (the browser tab: the frame itself
 * on a mouse, the frame's rounded `::before` with a finger). The tab draws no veil, the shape does
 * while the tab is held, so the veil keeps the shape's rounded corners instead of filling the tab
 * button's rectangle. As an inset shadow of its own layer it adds to the shape's other shadows
 * (the accent line). The close button beside the tab keeps its own veil.
 */
export const TAB_PRESS_FEEDBACK = {
  /** On the tab (a direct child of the frame). */
  control: "data-pressed:shadow-none",
  /** On the tab's frame. */
  frame: [
    "fine:transition-shadow fine:duration-200 fine:motion-reduce:transition-none",
    "fine:has-[>[role=tab][data-pressed]]:inset-shadow-[0_0_0_100vmax_var(--fd-pressed-bg)] fine:has-[>[role=tab][data-pressed]]:duration-0",
    "coarse:before:transition-shadow coarse:before:duration-200 coarse:before:motion-reduce:transition-none",
    "coarse:has-[>[role=tab][data-pressed]]:before:inset-shadow-[0_0_0_100vmax_var(--fd-pressed-bg)] coarse:has-[>[role=tab][data-pressed]]:before:duration-0",
  ].join(" "),
} as const;

/**
 * The press veil of a row opened by a button that takes the press for all of it (`HIT_AREA_OF_HOST`): the row's part
 * that opens it draws the veil, not the button on its name.
 */
export const HOST_PRESS_FEEDBACK = {
  control: "data-pressed:shadow-none",
  host: "transition-shadow duration-200 motion-reduce:transition-none has-[button[data-pressed]]:shadow-[inset_0_0_0_100vmax_var(--fd-pressed-bg)] has-[button[data-pressed]]:duration-0",
} as const;
