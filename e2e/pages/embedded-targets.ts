import { expect, type Locator } from "@playwright/test";
import { MIN_TOUCH_TARGET_PX } from "../../packages/web-core/src/gestures/gesture-constants.ts";

/**
 * The targets of icon buttons embedded in a tab or a job tile (ui-kit `EmbeddedButton`, owner
 * decision 2026-12-21), measured as the browser hit-tests them: the points around the button where
 * `elementFromPoint` lands on it. Their host is the nearest ancestor that clips (its `overflow`),
 * found by behaviour, not by markup.
 */

/** A finger's target: what an embedded button's target is at least on a phone. */
export const FINGER = MIN_TOUCH_TARGET_PX;

export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Target {
  /** Where a press hits the button, scanned through its middle across and down. */
  readonly hit: Box;
  /** The box of the nearest clipping ancestor, the button's host. */
  readonly host: Box;
  /** The target's designed size (`--fd-embedded-hit` where the button is), before clipping. */
  readonly size: number;
}

/**
 * A function run on an element in the page, from its source (the e2e code has no DOM types);
 * Playwright sends a function's own source, so it only calls the one written here.
 */
function inPage<Arg, Result>(source: string): (element: unknown, arg: Arg) => Result {
  return new Function("element", "arg", `return (${source})(element, arg);`) as (
    element: unknown,
    arg: Arg,
  ) => Result;
}

/** How far past the button the scan looks: more than any target reaches. */
const REACH = 48;

/**
 * Measures a button's target and its host, in the page (a string: the e2e code has no DOM types).
 * The host is the nearest ancestor whose `overflow` is not `visible`.
 */
const MEASURE = `(element, reach) => {
  const box = (rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
  let host = element.parentElement;
  while (host !== null && getComputedStyle(host).overflowX === "visible") host = host.parentElement;
  if (host === null) throw new Error("The button has no clipping host");
  const rect = element.getBoundingClientRect();
  const cx = (rect.left + rect.right) / 2;
  const cy = (rect.top + rect.bottom) / 2;
  const hits = (x, y) => document.elementFromPoint(x, y)?.closest("button") === element;
  const xs = [];
  for (let x = Math.floor(rect.left - reach); x <= rect.right + reach; x += 0.5) if (hits(x, cy)) xs.push(x);
  const ys = [];
  for (let y = Math.floor(rect.top - reach); y <= rect.bottom + reach; y += 0.5) if (hits(cx, y)) ys.push(y);
  if (xs.length === 0 || ys.length === 0) throw new Error("The button takes no press at its middle");
  return {
    hit: { left: Math.min(...xs), right: Math.max(...xs) + 0.5, top: Math.min(...ys), bottom: Math.max(...ys) + 0.5 },
    host: box(host.getBoundingClientRect()),
    size: parseFloat(getComputedStyle(element).getPropertyValue("--fd-embedded-hit")),
  };
}`;

/** Measures a button's target and its host (both in viewport pixels). */
export function measureTarget(button: Locator): Promise<Target> {
  return button.evaluate(inPage<number, Target>(MEASURE), REACH);
}

/** The box of an element (viewport pixels). */
export async function boxOf(element: Locator): Promise<Box> {
  const box = await element.boundingBox();
  if (box === null) throw new Error("The element is not shown");
  return { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height };
}

function overlaps(a: Box, b: Box): boolean {
  const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return across > 0.5 && down > 0.5;
}

/**
 * A button's target: its designed size (at least `minSize`, a finger on a phone) across and down
 * where its host is that large (else the host's size), inside the host's box, and clear of `apart`
 * (neighbouring elements' boxes and the targets of other buttons in the same host).
 */
export async function expectEmbeddedTarget(
  button: Locator,
  apart: readonly Box[] = [],
  minSize = 0,
): Promise<Target> {
  const target = await measureTarget(button);
  const { hit, host, size } = target;
  const name = (await button.getAttribute("aria-label")) ?? "the button";
  expect(size, `${name}: target size`).toBeGreaterThanOrEqual(minSize);
  expect(hit.right - hit.left, `${name}: target width`).toBeGreaterThanOrEqual(
    Math.min(size, host.right - host.left) - 1,
  );
  expect(hit.bottom - hit.top, `${name}: target height`).toBeGreaterThanOrEqual(
    Math.min(size, host.bottom - host.top) - 1,
  );
  expect(hit.left, `${name}: target's left in its host`).toBeGreaterThanOrEqual(host.left - 1);
  expect(hit.right, `${name}: target's right in its host`).toBeLessThanOrEqual(host.right + 1);
  expect(hit.top, `${name}: target's top in its host`).toBeGreaterThanOrEqual(host.top - 1);
  expect(hit.bottom, `${name}: target's bottom in its host`).toBeLessThanOrEqual(host.bottom + 1);
  for (const other of apart) {
    expect(overlaps(hit, other), `${name}: target clear of ${JSON.stringify(other)}`).toBe(false);
  }
  return target;
}

/** Moves the button into nested wrappers (see `rewrap`), in the page. */
const REWRAP = `(element, { depth, clipWidth }) => {
  const parent = element.parentElement;
  if (parent === null) throw new Error("The button has no parent");
  let inner = document.createElement("span");
  inner.style.display = "flex";
  inner.style.alignSelf = "stretch";
  parent.insertBefore(inner, element);
  for (let level = 1; level < depth; level++) {
    const wrapper = document.createElement("span");
    wrapper.style.display = "flex";
    inner.append(wrapper);
    inner = wrapper;
  }
  if (clipWidth !== undefined) {
    inner.style.overflow = "clip";
    inner.style.width = clipWidth + "px";
    inner.style.justifyContent = "center";
  }
  inner.append(element);
}`;

/**
 * Moves the button `depth` plain wrappers deep inside its parent, or (with `clipWidth`) into a
 * wrapper that clips to that width, to show the target follows the nearest clipping ancestor
 * through any nesting. It changes the page's DOM behind React: only at a test's end.
 */
export async function rewrap(button: Locator, depth: number, clipWidth?: number): Promise<void> {
  await button.evaluate(inPage<{ depth: number; clipWidth: number | undefined }, void>(REWRAP), {
    depth,
    clipWidth,
  });
}
