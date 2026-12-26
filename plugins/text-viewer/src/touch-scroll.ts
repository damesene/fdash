/** Whether a finger scrolls the text, or its momentum does. */

/** Some browsers never say that a scroll ended. */
const STILL_MS = 300;

export function watchTouchScroll(scroller: HTMLElement, onChange: (isTouched: boolean) => void): void {
  let fingers = 0;
  let still: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(still);
    if (fingers === 0) still = setTimeout(() => onChange(false), STILL_MS);
  };
  const touched = ({ touches }: TouchEvent) => {
    fingers = touches.length;
    if (fingers > 0) onChange(true);
    settle();
  };
  for (const type of ["touchstart", "touchend", "touchcancel"] as const)
    scroller.addEventListener(type, touched, { passive: true });
  scroller.addEventListener("scroll", settle, { passive: true });
}
