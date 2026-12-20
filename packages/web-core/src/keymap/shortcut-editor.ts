/**
 * The model of the keyboard shortcuts page (owner decision 2026-12-20): every command's chords as
 * edited, recording a new chord, a conflict to resolve or a refused chord, and the overrides to
 * store in the user settings (`keymap`; the defaults stay in code). Pure: the page draws it and
 * feeds it key presses and clicks.
 */
import { chordOf, type KeyInput } from "./chord.ts";
import { buildKeymap, type KeymapBindings } from "./keymap.ts";
import { isReservedChord } from "./reserved-chords.ts";

/** Something the page tells about the last recorded chord. */
export type ShortcutNotice =
  /** The chord is bound to `others` already: replace (move it here) or cancel. */
  | {
      readonly kind: "conflict";
      readonly commandId: string;
      readonly chord: string;
      readonly others: readonly string[];
    }
  /** The browser keeps the chord (`reserved-chords.ts`): refused. */
  | { readonly kind: "reserved"; readonly commandId: string; readonly chord: string };

export interface ShortcutEditor {
  readonly defaults: KeymapBindings;
  /** Every command's chords as edited, canonical; a command missing here has no chord. */
  readonly bindings: KeymapBindings;
  /** The command waiting for a key press ("Press keys…"), or `null`. */
  readonly recording: string | null;
  readonly notice: ShortcutNotice | null;
}

/** The editor for `defaults` with the user's stored `overrides`; invalid stored chords are dropped. */
export function startShortcutEditor(
  defaults: KeymapBindings,
  overrides: KeymapBindings = {},
): ShortcutEditor {
  const keymap = buildKeymap(defaults, overrides);
  const ids = Object.keys({ ...defaults, ...overrides });
  return {
    defaults,
    bindings: Object.fromEntries(ids.map((id) => [id, keymap.chordsOf(id)])),
    recording: null,
    notice: null,
  };
}

export function editedChords(editor: ShortcutEditor, commandId: string): readonly string[] {
  return editor.bindings[commandId] ?? [];
}

/** Waits for the next chord for `commandId`; a notice shown before goes away. */
export function startRecording(editor: ShortcutEditor, commandId: string): ShortcutEditor {
  return { ...editor, recording: commandId, notice: null };
}

export function cancelRecording(editor: ShortcutEditor): ShortcutEditor {
  return editor.recording === null ? editor : { ...editor, recording: null };
}

/**
 * A key pressed while recording. A modifier alone keeps waiting; Escape cancels; a chord the
 * browser keeps is refused; a chord bound elsewhere asks (`resolveConflict`); otherwise the chord
 * is added to the command. The keymap's `conflicts` decide what is bound elsewhere.
 */
export function recordKey(editor: ShortcutEditor, input: KeyInput): ShortcutEditor {
  const commandId = editor.recording;
  const chord = chordOf(input);
  if (commandId === null || chord === null) return editor;
  if (chord === "Escape") return cancelRecording(editor);
  const stopped = { ...editor, recording: null };
  if (isReservedChord(chord)) return { ...stopped, notice: { kind: "reserved", commandId, chord } };
  const current = editedChords(editor, commandId);
  if (current.includes(chord)) return { ...stopped, notice: null };
  const candidate = { ...editor.bindings, [commandId]: [...current, chord] };
  const others =
    buildKeymap(candidate)
      .conflicts.find((conflict) => conflict.chord === chord)
      ?.commandIds.filter((id) => id !== commandId) ?? [];
  if (others.length > 0) return { ...stopped, notice: { kind: "conflict", commandId, chord, others } };
  return { ...stopped, bindings: candidate, notice: null };
}

/** Answers a conflict: `replace` moves the chord from the other commands to this one. */
export function resolveConflict(editor: ShortcutEditor, answer: "replace" | "cancel"): ShortcutEditor {
  const notice = editor.notice;
  if (notice?.kind !== "conflict") return editor;
  if (answer === "cancel") return { ...editor, notice: null };
  const bindings: Record<string, readonly string[]> = { ...editor.bindings };
  for (const other of notice.others) {
    bindings[other] = editedChords(editor, other).filter((chord) => chord !== notice.chord);
  }
  bindings[notice.commandId] = [...editedChords(editor, notice.commandId), notice.chord];
  return { ...editor, bindings, notice: null };
}

export function dismissNotice(editor: ShortcutEditor): ShortcutEditor {
  return editor.notice === null ? editor : { ...editor, notice: null };
}

export function removeChord(editor: ShortcutEditor, commandId: string, chord: string): ShortcutEditor {
  const chords = editedChords(editor, commandId);
  if (!chords.includes(chord)) return editor;
  return {
    ...editor,
    bindings: { ...editor.bindings, [commandId]: chords.filter((other) => other !== chord) },
    notice: null,
  };
}

/** Back to the command's default chords. */
export function resetCommand(editor: ShortcutEditor, commandId: string): ShortcutEditor {
  return {
    ...editor,
    bindings: { ...editor.bindings, [commandId]: defaultChords(editor, commandId) },
    recording: null,
    notice: null,
  };
}

/** Every command back to its defaults. */
export function resetAll(editor: ShortcutEditor): ShortcutEditor {
  return startShortcutEditor(editor.defaults);
}

/** Whether the command's chords differ from its defaults (order counts: the first is shown). */
export function isChanged(editor: ShortcutEditor, commandId: string): boolean {
  return !sameChords(editedChords(editor, commandId), defaultChords(editor, commandId));
}

/**
 * What to store as the user's `keymap`: the chords of every command that differs from its
 * defaults (an empty list unbinds a default).
 */
export function keymapOverrides(editor: ShortcutEditor): Record<string, string[]> {
  const ids = Object.keys({ ...editor.defaults, ...editor.bindings }).sort();
  return Object.fromEntries(
    ids.filter((id) => isChanged(editor, id)).map((id) => [id, [...editedChords(editor, id)]]),
  );
}

/** Whether two stored keymaps say the same (the page's Save is off while nothing changed). */
export function sameOverrides(a: KeymapBindings, b: KeymapBindings): boolean {
  const keys = Object.keys({ ...a, ...b });
  return keys.every((key) => {
    const left = a[key];
    const right = b[key];
    return left !== undefined && right !== undefined && sameChords(left, right);
  });
}

function defaultChords(editor: ShortcutEditor, commandId: string): readonly string[] {
  return buildKeymap(editor.defaults).chordsOf(commandId);
}

function sameChords(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((chord, index) => chord === b[index]);
}
