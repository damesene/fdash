import { physicalCode } from "@fdash-app/contracts";

/**
 * Key chords (brief 11.4): matched on the physical key (`physicalCode`), written in canonical
 * form, modifiers in the order Ctrl, Alt, Shift, Meta, then the key (`Alt+F5`, `Ctrl+Shift+K`), so
 * equal chords are equal strings (the same form as `KeyChordSchema` in plugin manifests).
 */

/** What a chord is built from; `KeyboardEvent` has these fields. */
export interface KeyInput {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
]);

/** The key part of a chord: `KeyA` is `A`, `Digit1` is `1`; every other code stays as it is. */
export function keyName(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return code;
}

/** The canonical chord of a key press; `null` for a modifier pressed alone or an unknown key. */
export function chordOf(input: KeyInput): string | null {
  const code = physicalCode(input);
  if (code === "" || MODIFIER_CODES.has(code)) return null;
  const parts: string[] = [];
  if (input.ctrlKey) parts.push("Ctrl");
  if (input.altKey) parts.push("Alt");
  if (input.shiftKey) parts.push("Shift");
  if (input.metaKey) parts.push("Meta");
  parts.push(keyName(code));
  return parts.join("+");
}

/** The keys a browser moves the focus with: a command has them only where it can run. */
export const FOCUS_CHORDS: ReadonlySet<string> = new Set(["Tab", "Shift+Tab"]);

const ORDER = ["Ctrl", "Alt", "Shift", "Meta"] as const;

/** Key names a chord may end with: `keyName` of the `KeyboardEvent.code` values of a keyboard. */
const NAMED_KEYS = new Set([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
  ...[
    "Escape",
    "Tab",
    "Enter",
    "Space",
    "Backspace",
    "Delete",
    "Insert",
    "Home",
    "End",
    "PageUp",
    "PageDown",
  ],
  ...["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ContextMenu", "Pause", "PrintScreen", "ScrollLock"],
  ...["Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Backquote"],
  ...["Comma", "Period", "Slash", "IntlBackslash", "IntlRo", "IntlYen"],
  ...["NumpadAdd", "NumpadSubtract", "NumpadMultiply", "NumpadDivide", "NumpadDecimal", "NumpadEnter"],
  ...Array.from({ length: 10 }, (_, index) => `Numpad${index}`),
]);

/**
 * Whether a binding is a character rather than a key chord (owner decision 2026-12-21, `*` inverts
 * the selection): one printable character that is not a letter, digit or space, matched on the
 * character a key press types (`KeyboardEvent.key`) without Ctrl, Alt or Meta, so `*` works from
 * Shift+8 on a US keyboard, from the numpad and from any layout that has it somewhere else.
 */
export function isCharacterChord(text: string): boolean {
  return [...text].length === 1 && /^[^\p{L}\p{N}\p{M}\s]$/u.test(text);
}

/** The character binding a key press types (`isCharacterChord`), or `null`. */
export function characterOf(input: KeyInput): string | null {
  if (input.ctrlKey || input.altKey || input.metaKey) return null;
  return isCharacterChord(input.key) ? input.key : null;
}

/**
 * Brings a chord written by a person (`shift+ctrl+a`) into canonical form (`Ctrl+Shift+A`); `null`
 * when it is not a chord (no key, a repeated modifier). A character binding (`*`) stays as it is.
 */
export function canonicalChord(text: string): string | null {
  if (isCharacterChord(text)) return text;
  const parts = text.split("+").map((part) => part.trim());
  const key = parts.pop();
  if (key === undefined || key === "") return null;
  const modifiers = new Set<string>();
  for (const part of parts) {
    const modifier = ORDER.find((name) => name.toLowerCase() === part.toLowerCase());
    if (modifier === undefined || modifiers.has(modifier)) return null;
    modifiers.add(modifier);
  }
  const normalisedKey = key.length === 1 ? key.toUpperCase() : key;
  // An unknown key name would never match a key press; refusing it lets settings report it.
  if (!NAMED_KEYS.has(normalisedKey)) return null;
  return [...ORDER.filter((name) => modifiers.has(name)), normalisedKey].join("+");
}

/**
 * Whether a press types text (type to filter in a file list): a printable character without Ctrl,
 * Alt or Meta. Shift is allowed (capitals).
 */
export function isTypingKey(input: KeyInput): boolean {
  return (
    !input.ctrlKey && !input.altKey && !input.metaKey && [...input.key].length === 1 && input.key !== " "
  );
}
