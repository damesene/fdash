import { type RefObject, useLayoutEffect, useState } from "react";

/** The width of an element in rem, `undefined` before it was measured. What it means is decided by web-core. */
export function useWidthInRem(element: RefObject<HTMLElement | null>): number | undefined {
  const [width, setWidth] = useState<number | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `element` is a ref.
  useLayoutEffect(() => {
    const box = element.current;
    if (box === null) return undefined;
    const rem = Number.parseFloat(getComputedStyle(box.ownerDocument.documentElement).fontSize) || 16;
    const measure = () => setWidth(box.clientWidth / rem);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return width;
}
