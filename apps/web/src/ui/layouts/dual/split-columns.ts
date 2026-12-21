/**
 * The columns of the dual layout's rows that follow the splitter (owner decisions 2026-12-20 and
 * 2026-12-21): the left panel's share (`--split`, set inline), the 1 px splitter line, the right
 * panel. The header, the panels and the status lines use these same columns, so the right panel's
 * tabs and status line start exactly at the right panel's left edge.
 */
export const SPLIT_COLUMNS = "grid min-w-0 grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)]";

/**
 * The status lines' columns (owner decision 2026-12-21): the same three as `SPLIT_COLUMNS`, the
 * right panel's line ending where a fourth column, as wide as the All jobs button, starts. The
 * message band spans the first three (`STATUS_BAND_SPAN`), so it starts at the left panel's left
 * edge, covers both counts and the divider, and ends at All jobs without measuring anything.
 */
export const STATUS_COLUMNS =
  "relative grid min-w-0 grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)_auto]";

/**
 * Where the message band sits in `STATUS_COLUMNS`: absolutely positioned over the first row's
 * columns one to three (an absolute grid child takes its grid area as its box and no cell, so the
 * lines under it keep their places), above them.
 */
export const STATUS_BAND_SPAN = "absolute inset-0 col-start-1 col-end-4 row-start-1";
