/**
 * Key chords (brief 11.4): matched on the physical key (`KeyboardEvent.code`), written in canonical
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
  if (input.code === "" || MODIFIER_CODES.has(input.code)) return null;
  const parts: string[] = [];
  if (input.ctrlKey) parts.push("Ctrl");
  if (input.altKey) parts.push("Alt");
  if (input.shiftKey) parts.push("Shift");
  if (input.metaKey) parts.push("Meta");
  parts.push(keyName(input.code));
  return parts.join("+");
}

const ORDER = ["Ctrl", "Alt", "Shift", "Meta"] as const;

/**
 * Brings a chord written by a person (`shift+ctrl+a`) into canonical form (`Ctrl+Shift+A`); `null`
 * when it is not a chord (no key, a repeated modifier).
 */
export function canonicalChord(text: string): string | null {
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
  return [...ORDER.filter((name) => modifiers.has(name)), normalisedKey].join("+");
}

/**
 * Whether a press types text for quick search: a printable character without Ctrl, Alt or Meta.
 * Shift is allowed (capitals).
 */
export function isTypingKey(input: KeyInput): boolean {
  return (
    !input.ctrlKey && !input.altKey && !input.metaKey && [...input.key].length === 1 && input.key !== " "
  );
}
