import type { ScreenElementOf } from "@fdash-app/contracts";
import { arranged, isPressable } from "./arrangement.ts";
import { childrenOf, elementOf, type ScreenDescription } from "./description.ts";

export type ScreenShortcut = NonNullable<ScreenElementOf<"button">["shortcut"]>;

/** What keys mean anywhere in a screen. `isTyping`: undo and redo belong to the field. */
export function shortcutOf(
  { key, ctrl, shift }: { readonly key: string; readonly ctrl: boolean; readonly shift: boolean },
  isTyping: boolean,
): ScreenShortcut | undefined {
  if (!ctrl) return undefined;
  if (key === "Enter") return "done";
  if (isTyping) return undefined;
  if (key.toLowerCase() === "z") return shift ? "redo" : "undo";
  return key.toLowerCase() === "y" ? "redo" : undefined;
}

/** The button these keys press now: in an open dialog only its own. Without one for `done` it is the main button. */
export function buttonOfShortcut(
  screen: ScreenDescription,
  shortcut: ScreenShortcut | undefined,
): string | undefined {
  if (shortcut === undefined) return undefined;
  const { dialog, primary } = arranged(screen);
  const own = buttonIn(screen, [dialog ?? "root"], shortcut);
  const button = own ?? (shortcut === "done" ? primary : undefined);
  return button !== undefined && isPressable(screen, button) ? button : undefined;
}

function buttonIn(
  screen: ScreenDescription,
  ids: readonly string[],
  shortcut: ScreenShortcut,
): string | undefined {
  for (const id of ids) {
    if (elementOf(screen, id, "button")?.shortcut === shortcut) return id;
    const element = screen.elements.get(id);
    const inside = element === undefined ? undefined : buttonIn(screen, childrenOf(element), shortcut);
    if (inside !== undefined) return inside;
  }
  return undefined;
}
