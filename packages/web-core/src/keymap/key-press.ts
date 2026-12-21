/**
 * What a key press does (brief 11.4), decided once for the app's one key listener:
 * - dialogs handle their own keys, but a function key the app binds still never reaches the
 *   browser there (F5 would reload the page and lose what the dialog holds);
 * - in a text field only Escape is taken, so `*` and every other character are typed there;
 * - on other controls (buttons, the path bar) plain keys such as Tab, Enter and Space keep their
 *   usual meaning; chords with Ctrl, Alt or Meta, function keys and Escape still work;
 * - in a file list a chord's command runs, else a character binding's (`*` inverts the selection,
 *   from Shift+8 or the numpad); other printable characters are typed text (type to filter).
 */
import type { KeyEventLike } from "../ports/platform.ts";
import { characterOf, chordOf, isTypingKey } from "./chord.ts";
import { allowedInTextInput, type Keymap } from "./keymap.ts";

export type KeyPressAction =
  | { readonly kind: "ignore" }
  /** Only keep the browser's default from happening (a bound function key in a dialog). */
  | { readonly kind: "block" }
  | { readonly kind: "command"; readonly commandId: string }
  | { readonly kind: "type"; readonly text: string };

const IGNORE: KeyPressAction = { kind: "ignore" };

export function keyPressAction(event: Omit<KeyEventLike, "preventDefault">, keymap: Keymap): KeyPressAction {
  if (event.defaultPrevented || event.isComposing) return IGNORE;
  const chord = chordOf(event);
  if (chord === null) return IGNORE;
  const functionKey = /^F\d+$/.test(event.code);
  if (event.focus === "dialog") {
    return functionKey && keymap.commandFor(chord) !== undefined ? { kind: "block" } : IGNORE;
  }
  if (event.focus === "text" && !allowedInTextInput(chord)) return IGNORE;
  const inList = event.focus === "list" || event.focus === "page";
  const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !functionKey && chord !== "Escape";
  if (!inList && plain) return IGNORE;
  const character = inList ? characterOf(event) : null;
  const commandId =
    keymap.commandFor(chord) ?? (character === null ? undefined : keymap.commandFor(character));
  if (commandId !== undefined) return { kind: "command", commandId };
  return inList && isTypingKey(event) ? { kind: "type", text: event.key } : IGNORE;
}
