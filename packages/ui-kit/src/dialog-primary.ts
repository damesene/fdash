import { type KeyboardEvent, useEffect, useRef } from "react";

/**
 * Enter and the primary action of a modal view (owner decision 2026-12-21): the main button of the
 * actions bar runs on Enter wherever focus is in the view, unless the focused element gives Enter
 * a meaning of its own. Decided here once for every `Dialog`, `Sheet` and `Modal`.
 */

/** Marks the actions bar of a `DialogFrame`. */
export const ACTIONS_ATTRIBUTE = "data-dialog-actions";

/** Elements where Enter does something itself: a new line, pressing that button, following a link. */
const OWN_ENTER =
  "textarea, button, a[href], select, summary, [contenteditable=''], [contenteditable='true'], " +
  "[role=button], [role=link], [role=menuitem], [role=option], [role=checkbox], [role=switch], " +
  "[role=radio], [role=tab], [role=combobox], [role=slider]";

const FOCUSABLE =
  "button:not([disabled]), a[href], input:not([disabled]):not([type=hidden]), select:not([disabled]), " +
  "textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * The primary action of a modal view: the submit button of its actions bar, else the one drawn as
 * primary or dangerous (`Button` variant `primary` or `danger`). `null` when it has none (a
 * question whose answers weigh the same, such as a conflict).
 */
function primaryAction(view: Element): HTMLButtonElement | null {
  const bar = view.querySelector(`[${ACTIONS_ATTRIBUTE}]`);
  if (bar === null) return null;
  return (
    bar.querySelector<HTMLButtonElement>("button[type=submit]") ??
    bar.querySelector<HTMLButtonElement>("button[data-variant=primary], button[data-variant=danger]")
  );
}

/** Longer than any keyboard waits before it repeats a key that is held down (at most 1 s on Windows). */
export const HELD_KEY_GAP_MS = 1100;

/**
 * Where focus starts when the view marks no element (`data-autofocus`): on the primary action when
 * the body has no control of its own, so Enter confirms (focus would otherwise land on the first
 * button of the bar, often Cancel); `null` leaves the choice to Radix (the first control).
 */
export function startOnPrimary(view: Element): HTMLButtonElement | null {
  const inBody = [...view.querySelectorAll(FOCUSABLE)].some(
    (element) => element.closest(`[${ACTIONS_ATTRIBUTE}]`) === null,
  );
  if (inBody) return null;
  const primary = primaryAction(view);
  return primary === null || primary.disabled ? null : primary;
}

/**
 * Tells the repeats of a held Enter from new presses. `event.repeat` alone cannot: a macro key that sends a
 * key-down without a key-up leaves the key down for the system, which then calls every later press a repeat. A
 * held key goes on without a gap, from before the view opened or from the last press in it.
 */
function useHeldEnter(): (event: KeyboardEvent<HTMLElement>) => boolean {
  const last = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    // The clock of the events it is compared with.
    last.current = new Event("open").timeStamp;
  }, []);
  return (event) => {
    const gap = event.timeStamp - last.current;
    last.current = event.timeStamp;
    return event.repeat && gap <= HELD_KEY_GAP_MS;
  };
}

/** The key handler of a modal view: what Enter does in it. */
export function useEnterRunsPrimary(unasked = false): (event: KeyboardEvent<HTMLElement>) => void {
  const isHeld = useHeldEnter();
  return (event) => {
    if (event.key === "Enter") enterRunsPrimary(event, isHeld(event), unasked);
  };
}

/**
 * Enter anywhere in the view runs its primary action, as a click (a submit button submits the
 * form); a disabled one does nothing. Enter keeps its own meaning in a text area, on a button (Tab
 * moved focus to Cancel: Enter cancels), a link or another widget, and with a modifier key. A held Enter
 * that repeats presses no action, not even the focused one: it was meant for what was there before. In a
 * view that opened `unasked` only the button itself takes Enter.
 */
function enterRunsPrimary(event: KeyboardEvent<HTMLElement>, held: boolean, unasked: boolean): void {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
  const target = event.target;
  // React passes events up through portals: a view opened over this one answers its own Enter.
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
  const own = target.closest(OWN_ENTER) !== null;
  if (held && (!own || target.closest(`[${ACTIONS_ATTRIBUTE}]`) !== null)) {
    event.preventDefault();
    return;
  }
  if (own || unasked || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const primary = primaryAction(event.currentTarget);
  if (primary === null) return;
  event.preventDefault();
  if (!primary.disabled) primary.click();
}
