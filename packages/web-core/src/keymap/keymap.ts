/**
 * The keymap (brief 11.4): command ids to chords. Defaults below; a user's settings override the
 * chords of single commands (an empty list unbinds). Conflicts (one chord for several commands) are
 * reported for the settings page; meanwhile a command the user changed wins over one with its default
 * keys (a new default never takes a key the user gave away), then the first in id order.
 */
import { ENABLED_MODULES } from "../modules/registry.ts";
import { canonicalChord } from "./chord.ts";

export type KeymapBindings = Readonly<Record<string, readonly string[]>>;

/** The core's default keys. Commands of later milestones keep their keys reserved already. */
const CORE_KEYMAP: KeymapBindings = {
  // With two panels backwards is the same place (owner decision 2026-12-25).
  "panel.focusOther": ["Tab", "Shift+Tab"],
  // The usual key for a toolbar in web editors.
  "panel.focusButtons": ["Alt+F10"],
  "entry.open": ["Enter", "NumpadEnter"],
  "entry.contextMenu": ["Shift+F10", "ContextMenu"],
  "navigate.parent": ["Backspace"],
  "navigate.back": ["Alt+ArrowLeft"],
  "navigate.forward": ["Alt+ArrowRight"],
  // Not Alt+Home: the browser opens its home page with it (decisions-log 2026-12-22).
  "navigate.home": ["Alt+G"],
  "cursor.up": ["ArrowUp"],
  "cursor.down": ["ArrowDown"],
  "cursor.pageUp": ["PageUp"],
  "cursor.pageDown": ["PageDown"],
  "cursor.first": ["Home"],
  "cursor.last": ["End"],
  "selection.toggleAndDown": ["Insert", "Space"],
  "selection.extendUp": ["Shift+ArrowUp"],
  "selection.extendDown": ["Shift+ArrowDown"],
  "selection.all": ["Ctrl+A"],
  // A character binding: Shift+8 or the numpad's key (owner decision 2026-12-21).
  "selection.invert": ["*"],
  // A character binding too, from any layout or the numpad; Escape keeps the marks (owner decision 2026-12-24).
  "selection.clear": ["/"],
  "entry.rename": ["F2", "Shift+F6"],
  "entry.view": ["F3"],
  "entry.copy": ["F5"],
  "entry.move": ["F6"],
  "folder.create": ["F7"],
  "entry.delete": ["F8", "Delete"],
  "clipboard.copy": ["Ctrl+C"],
  "clipboard.cut": ["Ctrl+X"],
  "clipboard.paste": ["Ctrl+V"],
  "tab.new": ["Alt+T"],
  "tab.close": ["Alt+W"],
  "tab.previous": ["Alt+Comma"],
  "tab.next": ["Alt+Period"],
  // With Shift the tab itself goes the way Alt+, and Alt+. walk (decisions-log 2026-12-22).
  "tab.moveLeft": ["Alt+Shift+Comma"],
  "tab.moveRight": ["Alt+Shift+Period"],
  "tab.moveToOther": ["Alt+Shift+M"],
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => [`tab.goto${index + 1}`, [`Alt+${index + 1}`]]),
  ),
  "root.chooseLeft": ["Alt+F1"],
  "root.chooseRight": ["Alt+F2"],
  "view.refresh": ["Alt+R"],
  "view.toggleHidden": ["Alt+H"],
  "view.sortBy.name": ["Ctrl+Alt+N"],
  "view.sortBy.ext": ["Ctrl+Alt+E"],
  "view.sortBy.size": ["Ctrl+Alt+S"],
  "view.sortBy.mtime": ["Ctrl+Alt+D"],
  "path.edit": ["Alt+L"],
  "panel.swap": ["Ctrl+U"],
  "jobs.toggle": ["Alt+J"],
  // The places view (roots and what modules add) without a module's own entry point.
  "places.show": ["Alt+B"],
};

/** The default desktop keymap: the core's keys and those of the enabled modules. */
export const DEFAULT_DESKTOP_KEYMAP: KeymapBindings = { ...CORE_KEYMAP, ...ENABLED_MODULES.keymap };

export interface Keymap {
  /** The command bound to a canonical chord. */
  readonly commandFor: (chord: string) => string | undefined;
  /** Every bound chord with the command it runs. */
  readonly bound: ReadonlyMap<string, string>;
  /** Chords of a command, for menus and the function-key bar. */
  readonly chordsOf: (commandId: string) => readonly string[];
  readonly conflicts: readonly { readonly chord: string; readonly commandIds: readonly string[] }[];
  /** Chords in user settings that are not chords; they are ignored. */
  readonly invalid: readonly { readonly commandId: string; readonly chord: string }[];
}

/**
 * The keymap of a window that has only some commands: the keys of the others are the browser's there (F5 loads the
 * window again; in the desktop app, which has no menu, it does nothing). `chordsOf` still knows them, as a kind of tab may use the key of a command for something else.
 */
export function keymapOf(keymap: Keymap, has: (commandId: string) => boolean): Keymap {
  const bound = new Map([...keymap.bound].filter(([, commandId]) => has(commandId)));
  return { ...keymap, bound, commandFor: (chord) => bound.get(chord) };
}

export function buildKeymap(defaults: KeymapBindings, overrides: KeymapBindings = {}): Keymap {
  const bindings = new Map<string, readonly string[]>();
  const invalid: { commandId: string; chord: string }[] = [];
  for (const [commandId, chords] of Object.entries({ ...defaults, ...overrides })) {
    const canonical: string[] = [];
    for (const chord of chords) {
      const parsed = canonicalChord(chord);
      if (parsed === null) invalid.push({ commandId, chord });
      else if (!canonical.includes(parsed)) canonical.push(parsed);
    }
    bindings.set(commandId, canonical);
  }
  const byChord = new Map<string, string[]>();
  const ids = [...bindings.keys()].sort();
  const changed = (commandId: string) => commandId in overrides;
  for (const commandId of [...ids.filter(changed), ...ids.filter((id) => !changed(id))]) {
    for (const chord of bindings.get(commandId) ?? []) {
      byChord.set(chord, [...(byChord.get(chord) ?? []), commandId]);
    }
  }
  const conflicts = [...byChord.entries()]
    .filter(([, commandIds]) => commandIds.length > 1)
    .map(([chord, commandIds]) => ({ chord, commandIds }));
  const bound = new Map<string, string>();
  for (const [chord, [first]] of byChord) if (first !== undefined) bound.set(chord, first);
  return {
    commandFor: (chord) => bound.get(chord),
    bound,
    chordsOf: (commandId) => bindings.get(commandId) ?? [],
    conflicts,
    invalid,
  };
}

/**
 * The stored overrides that belong to a command the app has: a default binding or a registered
 * command (plugins included). An id no command has any more (a command removed in a later version,
 * such as `file.copyTo`) is dropped, so it never takes a chord from a live command and the keyboard
 * shortcuts page never reports a conflict with a command it does not list. The shortcuts page
 * saves only what this keeps, so a stale id also leaves the stored settings on the next save.
 */
export function knownOverrides(
  defaults: KeymapBindings,
  overrides: KeymapBindings,
  isRegistered: (commandId: string) => boolean,
): KeymapBindings {
  return Object.fromEntries(
    Object.entries(overrides).filter(([commandId]) => commandId in defaults || isRegistered(commandId)),
  );
}

/**
 * Whether a chord may run while focus is in a text input: only Escape (brief 11.4), for a module's
 * default key or stored settings that name it (it cannot be recorded). The app's own fields take it
 * first.
 */
export function allowedInTextInput(chord: string): boolean {
  return chord === "Escape";
}
