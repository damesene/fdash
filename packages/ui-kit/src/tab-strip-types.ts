import type { FileIconType } from "./file-type-icon.tsx";

/** One tab of a `TabStrip`. */
export interface TabStripTab {
  readonly id: string;
  /** The accessible name: the folder's name, or the whole path where names repeat. */
  readonly title: string;
  /** The folder's name, shown at the tab's end; the title when not given. */
  readonly name?: string;
  /** Where the strip has tabs of the same name: the path's start before the name ("/media/"). */
  readonly start?: string;
  /** Where the strip has tabs of the same name: the folders kept between start and name ("…/a/"). */
  readonly middle?: string;
  readonly locked: boolean;
  /** `false`: the tab cannot be closed (a panel's last tab) and has no close button. */
  readonly closable?: boolean;
  /**
   * An icon shown instead of the name (which stays the tab's accessible name), e.g. the roots
   * overview's drive (owner decision 2026-12-20: its `/` read like the path).
   */
  readonly icon?: FileIconType;
  /** Draws a separator before this tab (the single layout: where the second panel's tabs start). */
  readonly separatorBefore?: boolean;
}
