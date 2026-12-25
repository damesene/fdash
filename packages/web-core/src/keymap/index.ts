/** The keymap: chords, default bindings and the keyboard shortcuts page's model. */
export {
  canonicalChord,
  characterOf,
  chordOf,
  isCharacterChord,
  isTypingKey,
  type KeyInput,
  keyName,
} from "./chord.ts";
export { type KeyPressAction, keyPressAction } from "./key-press.ts";
export {
  allowedInTextInput,
  buildKeymap,
  DEFAULT_DESKTOP_KEYMAP,
  type Keymap,
  type KeymapBindings,
  keymapOf,
  knownOverrides,
} from "./keymap.ts";
export { pageKeys } from "./page-keys.ts";
export * from "./reserved-chords.ts";
export * from "./shortcut-editor.ts";
export * from "./shortcut-groups.ts";
export * from "./shortcut-sections.ts";
