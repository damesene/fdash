import { describe, expect, it } from "vitest";
import type { KeyInput } from "./chord.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "./keymap.ts";
import { isReservedChord, RESERVED_CHORDS } from "./reserved-chords.ts";
import {
  cancelRecording,
  dismissNotice,
  editedChords,
  isChanged,
  keymapOverrides,
  recordKey,
  removeChord,
  resetAll,
  resetCommand,
  resolveConflict,
  sameOverrides,
  startRecording,
  startShortcutEditor,
} from "./shortcut-editor.ts";
import { shortcutGroup } from "./shortcut-groups.ts";
import { shortcutSections } from "./shortcut-sections.ts";

const press = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  key: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

const DEFAULTS = {
  "entry.copy": ["F5"],
  "clipboard.copy": ["Ctrl+C"],
  "entry.rename": ["F2", "Shift+F6"],
  "cursor.up": ["ArrowUp"],
};

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

describe("reserved chords", () => {
  it("are canonical and never among the defaults", () => {
    expect(RESERVED_CHORDS.length).toBeGreaterThan(0);
    for (const chord of RESERVED_CHORDS) expect(isReservedChord(chord)).toBe(true);
    const defaults = Object.values(DEFAULT_DESKTOP_KEYMAP).flat();
    expect(defaults.filter(isReservedChord)).toEqual([]);
    expect(["Ctrl+W", "Ctrl+T", "Ctrl+N", "Ctrl+Shift+T", "Ctrl+Tab", "F11"].every(isReservedChord)).toBe(
      true,
    );
    expect(isReservedChord("Ctrl+Shift+C")).toBe(false);
  });
});

describe("the shortcut editor", () => {
  it("starts from the defaults with the stored overrides, dropping invalid chords", () => {
    const editor = startShortcutEditor(DEFAULTS, { "entry.copy": ["shift+ctrl+c", "Ctrl+Kye"], "x.y": [] });
    expect(editedChords(editor, "entry.copy")).toEqual(["Ctrl+Shift+C"]);
    expect(editedChords(editor, "entry.rename")).toEqual(["F2", "Shift+F6"]);
    expect(keymapOverrides(editor)).toEqual({ "entry.copy": ["Ctrl+Shift+C"] });
  });

  it("records the next chord; a modifier alone keeps waiting and Escape cancels", () => {
    let editor = startRecording(startShortcutEditor(DEFAULTS), "entry.copy");
    expect(editor.recording).toBe("entry.copy");
    editor = recordKey(editor, press("ShiftLeft", { shiftKey: true }));
    expect(editor.recording).toBe("entry.copy");
    editor = recordKey(editor, press("KeyC", { ctrlKey: true, shiftKey: true }));
    expect(editor.recording).toBeNull();
    expect(editedChords(editor, "entry.copy")).toEqual(["F5", "Ctrl+Shift+C"]);
    expect(isChanged(editor, "entry.copy")).toBe(true);

    const cancelled = recordKey(startRecording(editor, "cursor.up"), press("Escape"));
    expect(cancelled.recording).toBeNull();
    expect(editedChords(cancelled, "cursor.up")).toEqual(["ArrowUp"]);
    expect(cancelRecording(cancelled)).toBe(cancelled);
    expect(recordKey(cancelled, press("KeyA"))).toBe(cancelled);
  });

  it("asks on a conflict: replace moves the chord, cancel keeps both as they were", () => {
    const asked = recordKey(
      startRecording(startShortcutEditor(DEFAULTS), "entry.copy"),
      press("KeyC", { ctrlKey: true }),
    );
    expect(asked.notice).toEqual({
      kind: "conflict",
      commandId: "entry.copy",
      chord: "Ctrl+C",
      others: ["clipboard.copy"],
    });
    expect(editedChords(asked, "entry.copy")).toEqual(["F5"]);

    const replaced = resolveConflict(asked, "replace");
    expect(replaced.notice).toBeNull();
    expect(editedChords(replaced, "entry.copy")).toEqual(["F5", "Ctrl+C"]);
    expect(editedChords(replaced, "clipboard.copy")).toEqual([]);
    expect(keymapOverrides(replaced)).toEqual({ "clipboard.copy": [], "entry.copy": ["F5", "Ctrl+C"] });

    const cancelled = resolveConflict(asked, "cancel");
    expect(cancelled.notice).toBeNull();
    expect(keymapOverrides(cancelled)).toEqual({});
    expect(resolveConflict(cancelled, "replace")).toBe(cancelled);
  });

  it("refuses chords the browser keeps", () => {
    const refused = recordKey(
      startRecording(startShortcutEditor(DEFAULTS), "entry.copy"),
      press("KeyW", { ctrlKey: true }),
    );
    expect(refused.notice).toEqual({ kind: "reserved", commandId: "entry.copy", chord: "Ctrl+W" });
    expect(refused.recording).toBeNull();
    expect(editedChords(refused, "entry.copy")).toEqual(["F5"]);
    expect(dismissNotice(refused).notice).toBeNull();
  });

  it("ignores a chord the command has already", () => {
    const editor = recordKey(startRecording(startShortcutEditor(DEFAULTS), "entry.copy"), press("F5"));
    expect(editor.notice).toBeNull();
    expect(editedChords(editor, "entry.copy")).toEqual(["F5"]);
  });

  it("removes one chord, resets one command and resets all", () => {
    let editor = removeChord(startShortcutEditor(DEFAULTS), "entry.copy", "F5");
    editor = removeChord(editor, "entry.rename", "F2");
    expect(keymapOverrides(editor)).toEqual({ "entry.copy": [], "entry.rename": ["Shift+F6"] });
    expect(removeChord(editor, "entry.copy", "F5")).toBe(editor);
    editor = resetCommand(editor, "entry.copy");
    expect(editedChords(editor, "entry.copy")).toEqual(["F5"]);
    expect(keymapOverrides(editor)).toEqual({ "entry.rename": ["Shift+F6"] });
    expect(keymapOverrides(resetAll(editor))).toEqual({});
  });

  it("stores chords of commands without defaults and compares stored keymaps", () => {
    const editor = recordKey(
      startRecording(startShortcutEditor(DEFAULTS), "tab.duplicate"),
      press("KeyD", { altKey: true }),
    );
    expect(keymapOverrides(editor)).toEqual({ "tab.duplicate": ["Alt+D"] });
    expect(sameOverrides({ a: ["F1"] }, { a: ["F1"] })).toBe(true);
    expect(sameOverrides({ a: ["F1"] }, { a: ["F2"] })).toBe(false);
    expect(sameOverrides({ a: [] }, {})).toBe(false);
  });
});

describe("the shortcut page sections", () => {
  const commands = [
    { id: "entry.copy", title: "Copy" },
    { id: "clipboard.copy", title: "Copy to clipboard" },
    { id: "entry.rename", title: "Rename" },
    { id: "cursor.up", title: "Up" },
    { id: "jobs.toggle", title: "Show jobs" },
    // A command that declares its group (a feature module's) is listed there, whatever its id.
    { id: "feature.keep", title: "Keep tabs", group: "tabs" as const },
  ];

  it("group commands in the page's order and sort them by title", () => {
    const sections = shortcutSections(startShortcutEditor(DEFAULTS), commands, "", byText);
    expect(sections.map((section) => [section.group, section.rows.map((row) => row.title)])).toEqual([
      ["navigation", ["Up"]],
      ["files", ["Copy", "Rename"]],
      ["clipboard", ["Copy to clipboard"]],
      ["tabs", ["Keep tabs"]],
      ["other", ["Show jobs"]],
    ]);
    expect(shortcutGroup("entry.open")).toBe("navigation");
    expect(shortcutGroup("feature.keep")).toBe("other");
    expect(shortcutGroup("feature.keep", "tabs")).toBe("tabs");
    expect(shortcutGroup("tab.new", "other")).toBe("other");
    expect(shortcutGroup("panel.swap")).toBe("panels");
    expect(shortcutGroup("plugin.zip.pack")).toBe("other");
  });

  it("filter by title or chord, in any modifier order", () => {
    const editor = startShortcutEditor(DEFAULTS);
    const titles = (query: string) =>
      shortcutSections(editor, commands, query, byText).flatMap((section) =>
        section.rows.map((row) => row.title),
      );
    expect(titles("copy")).toEqual(["Copy", "Copy to clipboard"]);
    expect(titles("f6")).toEqual(["Rename"]);
    expect(titles("c+ctrl")).toEqual([]);
    expect(titles("  ctrl+c ")).toEqual(["Copy to clipboard"]);
    expect(titles("nothing")).toEqual([]);
  });

  it("mark changed and recording rows and list chords shared with other commands", () => {
    const editor = startRecording(startShortcutEditor(DEFAULTS, { "cursor.up": ["F5"] }), "entry.rename");
    const rows = shortcutSections(editor, commands, "", byText).flatMap((section) => section.rows);
    const row = (id: string) => rows.find((candidate) => candidate.commandId === id);
    expect(row("cursor.up")).toMatchObject({
      changed: true,
      conflicts: [{ chord: "F5", others: ["entry.copy"] }],
    });
    expect(row("entry.copy")?.conflicts).toEqual([{ chord: "F5", others: ["cursor.up"] }]);
    expect(row("entry.rename")).toMatchObject({ recording: true, changed: false, conflicts: [] });
  });
});
