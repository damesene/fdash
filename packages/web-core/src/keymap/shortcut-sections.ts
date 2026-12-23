/**
 * What the keyboard shortcuts page lists (owner decision 2026-12-20): the registry's commands in
 * their groups, filtered by a search over the title and the chords, each with its edited chords,
 * whether it differs from the defaults and the other commands sharing one of its chords.
 */
import { canonicalChord } from "./chord.ts";
import { buildKeymap } from "./keymap.ts";
import { editedChords, isChanged, type ShortcutEditor } from "./shortcut-editor.ts";
import { SHORTCUT_GROUPS, type ShortcutGroup, shortcutGroup } from "./shortcut-groups.ts";

/** A command as the page shows it: its id, translated title and the group it declares, if any. */
export interface ShortcutCommand {
  readonly id: string;
  readonly title: string;
  readonly group?: ShortcutGroup;
}

export interface ShortcutRow {
  readonly commandId: string;
  readonly title: string;
  readonly chords: readonly string[];
  /** The chords differ from the defaults ("Reset" is offered). */
  readonly changed: boolean;
  /** Waiting for a key press. */
  readonly recording: boolean;
  /** Chords of this command that other commands have too (a plugin's, a stored keymap's). */
  readonly conflicts: readonly { readonly chord: string; readonly others: readonly string[] }[];
}

export interface ShortcutSection {
  readonly group: ShortcutGroup;
  readonly rows: readonly ShortcutRow[];
}

/**
 * The page's sections in group order, rows sorted by title with `compare`; empty sections are left
 * out. `query` matches a title or a chord as a part (case ignored), or a whole chord written in any
 * modifier order (`shift+ctrl+c`).
 */
export function shortcutSections(
  editor: ShortcutEditor,
  commands: readonly ShortcutCommand[],
  query: string,
  compare: (a: string, b: string) => number,
): readonly ShortcutSection[] {
  const conflicts = buildKeymap(editor.bindings).conflicts;
  const matches = matcher(query);
  const declared = new Map(commands.map((command) => [command.id, command.group]));
  const rows = commands
    .map((command): ShortcutRow => {
      const chords = editedChords(editor, command.id);
      return {
        commandId: command.id,
        title: command.title,
        chords,
        changed: isChanged(editor, command.id),
        recording: editor.recording === command.id,
        conflicts: conflicts
          .filter((conflict) => conflict.commandIds.includes(command.id))
          .map(({ chord, commandIds }) => ({ chord, others: commandIds.filter((id) => id !== command.id) })),
      };
    })
    .filter(matches)
    .sort((a, b) => compare(a.title, b.title));
  return SHORTCUT_GROUPS.map((group) => ({
    group,
    rows: rows.filter((row) => shortcutGroup(row.commandId, declared.get(row.commandId)) === group),
  })).filter((section) => section.rows.length > 0);
}

function matcher(query: string): (row: ShortcutRow) => boolean {
  const text = query.trim().toLowerCase();
  if (text === "") return () => true;
  const chord = canonicalChord(query.trim());
  return (row) =>
    row.title.toLowerCase().includes(text) ||
    row.chords.some((bound) => bound === chord || bound.toLowerCase().includes(text));
}
