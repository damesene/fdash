import { SCREEN_ROOT } from "@fdash-app/contracts";
import { elementOf, type ScreenDescription } from "./description.ts";

/**
 * Dialogs the user closed, by the message that said so. fdash closes them itself: a plugin that does not take its dialog away
 * must not keep the user in it.
 */
export type ClosedDialogs = ReadonlyMap<string, number>;

/** The screen without the dialogs the user closed. */
export function withoutClosed(screen: ScreenDescription, closed: ClosedDialogs): ScreenDescription {
  const root = elementOf(screen, SCREEN_ROOT, "screen");
  if (closed.size === 0 || root === undefined) return screen;
  const children = root.children.filter((id) => !closed.has(id));
  return { ...screen, elements: new Map(screen.elements).set(SCREEN_ROOT, { ...root, children }) };
}

/**
 * Those that stay closed after an update. One that went is forgotten, so it shows when it comes back; and so is one that is still
 * described after the plugin answered something the user pressed later (`pressed`), as that may have opened it again. While the
 * plugin still works on the closing (`busy`) it is on its way out.
 */
export function stillClosed(
  closed: ClosedDialogs,
  screen: ScreenDescription,
  { pressed, answers }: { readonly pressed: number; readonly answers: number },
): ClosedDialogs {
  if (closed.size === 0) return closed;
  return new Map(
    [...closed].filter(([id, n]) => {
      const dialog = elementOf(screen, id, "dialog");
      return dialog !== undefined && (dialog.busy === true || !(pressed > n && answers >= pressed));
    }),
  );
}

/** The dialogs that nobody asked for: they came with an update that answers nothing the user pressed. */
export function unaskedDialogs(
  known: ReadonlySet<string>,
  before: ScreenDescription,
  screen: ScreenDescription,
  isAnswer: boolean,
): ReadonlySet<string> {
  // The handler of a button may still be at work after its press was answered.
  const isAwaited =
    isAnswer || [...before.elements.values()].some((one) => one.type === "button" && one.busy === true);
  const dialogs = [...screen.elements.values()].filter(({ type }) => type === "dialog");
  return new Set(
    dialogs.flatMap(({ id }) => {
      const isNew = elementOf(before, id, "dialog") === undefined;
      return (isNew ? !isAwaited : known.has(id)) ? [id] : [];
    }),
  );
}
