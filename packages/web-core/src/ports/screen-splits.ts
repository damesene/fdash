/**
 * Where the user put the border between a described screen and its details, per screen and device (ADR-0050): the share of
 * the width in percent that is left of it. Reading never fails; what cannot be kept lasts for this page.
 */
export interface ScreenSplits {
  /** `undefined`: never moved, or put back. */
  get(screen: string): number | undefined;
  set(screen: string, share: number | undefined): void;
}
