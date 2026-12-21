/**
 * The columns of the dual layout's rows that follow the splitter (owner decisions 2026-12-20 and
 * 2026-12-21): the left panel's share (`--split`, set inline), the 1 px splitter line, the right
 * panel. The header, the panels and the status lines use these same columns, so the right panel's
 * tabs and status line start exactly at the right panel's left edge.
 */
export const SPLIT_COLUMNS = "grid min-w-0 grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)]";
