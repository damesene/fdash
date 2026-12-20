import {
  cancelRecording,
  DEFAULT_DESKTOP_KEYMAP,
  dismissNotice,
  type KeyInput,
  type KeymapBindings,
  keymapOverrides,
  recordKey,
  removeChord,
  resetAll,
  resetCommand,
  resolveConflict,
  type ShortcutCommand,
  type ShortcutEditor,
  sameOverrides,
  shortcutSections,
  startRecording,
  startShortcutEditor,
} from "@fdash/web-core";
import { useMemo, useState } from "react";

/**
 * The keyboard shortcuts page's state (the web-core `ShortcutEditor`) for the user's stored
 * `keymap`: what the page draws and what its controls do. Nothing is stored until `overrides` is
 * saved.
 */
export function useShortcutEditor(
  stored: KeymapBindings,
  commands: readonly ShortcutCommand[],
  compare: (a: string, b: string) => number,
) {
  const [initial] = useState(() => startShortcutEditor(DEFAULT_DESKTOP_KEYMAP, stored));
  const [editor, setEditor] = useState<ShortcutEditor>(initial);
  const [query, setQuery] = useState("");
  const sections = useMemo(
    () => shortcutSections(editor, commands, query, compare),
    [editor, commands, query, compare],
  );
  const overrides = keymapOverrides(editor);
  const change = (update: (current: ShortcutEditor) => ShortcutEditor) => setEditor(update);
  return {
    sections,
    notice: editor.notice,
    query,
    setQuery,
    overrides,
    changed: !sameOverrides(overrides, keymapOverrides(initial)),
    startRecording: (commandId: string) => change((current) => startRecording(current, commandId)),
    cancelRecording: () => change(cancelRecording),
    recordKey: (input: KeyInput) => change((current) => recordKey(current, input)),
    replace: () => change((current) => resolveConflict(current, "replace")),
    keep: () => change((current) => resolveConflict(current, "cancel")),
    dismiss: () => change(dismissNotice),
    remove: (commandId: string, chord: string) => change((current) => removeChord(current, commandId, chord)),
    reset: (commandId: string) => change((current) => resetCommand(current, commandId)),
    resetAll: () => change(resetAll),
  };
}
