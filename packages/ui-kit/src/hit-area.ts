/**
 * Extends the clickable area of a control to `--fd-hit-area` (44 px on coarse input, brief 11.7
 * item 11) with an invisible pseudo-element centred on it, without changing its visual size. On
 * fine input the variable is 0, so the area is the control itself. Controls in a row keep
 * `--fd-control-gap` apart, which is at least the extension on each side, so an extension never
 * covers a neighbour's visible box. The control needs `relative`, which the class includes.
 */
export const HIT_AREA =
  "relative after:absolute after:top-1/2 after:left-1/2 after:h-[max(100%,var(--fd-hit-area))] after:w-[max(100%,var(--fd-hit-area))] after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";

/**
 * For a `Button` whose clickable area is the whole element it stands in (a row of a list opened by its name): the
 * nearest `relative` ancestor. What comes after it there and has to be clicked itself needs `relative` too.
 */
export const HIT_AREA_OF_HOST =
  "static after:inset-0 after:size-full after:translate-x-0 after:translate-y-0";
