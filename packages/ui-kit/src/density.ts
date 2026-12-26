/**
 * Sizes the JavaScript needs in pixels (the virtualised file list positions rows without measuring
 * them), one value per density. `theme.css` sets the same numbers as `--fd-*` tokens for the
 * classes; `tooling/architecture/src/density-tokens.test.ts` compares both, so a size is changed in both places of one commit.
 *
 * Density follows the input (brief 11.3): fine input (a mouse) is the compact desktop; coarse
 * input (a finger) is `compact` by default or `comfortable` (a device setting, owner decision
 * 2026-12-20). Only token values differ between densities.
 */

/** How much room the touch UI takes: `compact` (default) or `comfortable` (larger rows). */
export type Density = "compact" | "comfortable";

export interface ListMetrics {
  /** Height of a one-line row of the details list (`--fd-row-height`). */
  readonly rowHeight: number;
  /** Height of a two-line row of the compact list (`--fd-row2-height`). */
  readonly twoLineRowHeight: number;
  /** Size of the type icon of a two-line row (`--fd-row-icon-size`). */
  readonly rowIconSize: number;
}

/** Fine input: the desktop as before the phone redesign. */
export const FINE_METRICS: ListMetrics = { rowHeight: 28, twoLineRowHeight: 36, rowIconSize: 24 };

/** Coarse input, per density. */
export const COARSE_METRICS: Readonly<Record<Density, ListMetrics>> = {
  compact: { rowHeight: 36, twoLineRowHeight: 36, rowIconSize: 28 },
  comfortable: { rowHeight: 44, twoLineRowHeight: 44, rowIconSize: 32 },
};

/**
 * Smallest width of a file panel next to the other one (`--fd-panel-min-width`): the splitter stops
 * here, so the Name column keeps room beside the extension, size and date columns.
 */
export const PANEL_MIN_WIDTH_PX = 280;

/**
 * Height of the path row (breadcrumbs) on coarse input (`--fd-pathbar-height`), both densities:
 * a row of the list, not a 44 px hit area (owner decision 2026-12-20). Its crumbs stay at least
 * 44 px wide; the touch checks of the e2e suite reach this high, not 44 px.
 */
export const PATH_ROW_HEIGHT_PX = 36;

/**
 * One button slot of the phone's action bar on coarse input (both densities): the touch hit area
 * (`--fd-hit-area`), which is a 36 px button (`--fd-control-height`) and the 8 px gap after it
 * (`--fd-control-gap`). The bar measures its real slots; this estimates them where it is not shown.
 */
export const ACTION_BAR_SLOT_PX = 44;

/**
 * Room the action bar keeps besides its buttons, for the estimate: its padding, and in selection
 * mode also Done and the selected count.
 */
export const ACTION_BAR_RESERVED_PX = { browsing: 16, selection: 140 };

/** Height of a record table's row with a picture (`--fd-picture-row` and its margin), on any input. */
export const PICTURE_ROW_HEIGHT_PX = 56;

/** The list sizes for an input and density. */
export function listMetrics(input: "fine" | "coarse", density: Density): ListMetrics {
  return input === "fine" ? FINE_METRICS : COARSE_METRICS[density];
}
