import { KeyChordSchema } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { canonicalChord, chordOf, isTypingKey, type KeyInput } from "./chord.ts";
import { allowedInTextInput, buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "./keymap.ts";

const press = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  key: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("chords", () => {
  it("are built from the physical key in canonical modifier order", () => {
    expect(chordOf(press("KeyT", { altKey: true }))).toBe("Alt+T");
    expect(chordOf(press("KeyK", { shiftKey: true, ctrlKey: true, metaKey: true }))).toBe(
      "Ctrl+Shift+Meta+K",
    );
    expect(chordOf(press("Digit3", { altKey: true }))).toBe("Alt+3");
    expect(chordOf(press("F5"))).toBe("F5");
    expect(chordOf(press("ShiftLeft", { shiftKey: true }))).toBeNull();
  });

  it("ignore the layout: Option+T on macOS types a dagger but is still Alt+T", () => {
    expect(chordOf(press("KeyT", { altKey: true, key: "†" }))).toBe("Alt+T");
  });

  it("canonicalise what people write and reject repeated modifiers", () => {
    expect(canonicalChord("shift+ctrl+a")).toBe("Ctrl+Shift+A");
    expect(canonicalChord("Alt+Alt+X")).toBeNull();
    expect(canonicalChord("Ctrl+")).toBeNull();
    expect(canonicalChord("Ctrl+Kye")).toBeNull();
    expect(canonicalChord("alt+arrowup")).toBeNull();
    expect(canonicalChord("Alt+ArrowUp")).toBe("Alt+ArrowUp");
  });

  it("tell typing for quick search apart from shortcuts", () => {
    expect(isTypingKey(press("KeyA", { key: "a" }))).toBe(true);
    expect(isTypingKey(press("KeyA", { key: "A", shiftKey: true }))).toBe(true);
    expect(isTypingKey(press("KeyA", { key: "a", ctrlKey: true }))).toBe(false);
    expect(isTypingKey(press("Space", { key: " " }))).toBe(false);
    expect(isTypingKey(press("Enter", { key: "Enter" }))).toBe(false);
  });
});

describe("keymap", () => {
  it("binds every default chord once, in the plugin manifest's canonical form", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    expect(keymap.conflicts).toEqual([]);
    expect(keymap.invalid).toEqual([]);
    for (const chords of Object.values(DEFAULT_DESKTOP_KEYMAP)) {
      for (const chord of chords) expect(KeyChordSchema.safeParse(chord).success, chord).toBe(true);
    }
    expect(keymap.commandFor("Alt+5")).toBe("tab.goto5");
    expect(keymap.chordsOf("entry.delete")).toEqual(["F8", "Delete"]);
  });

  it("opens the bookmark hotlist with Ctrl+D (Total Commander's directory hotlist)", () => {
    expect(buildKeymap(DEFAULT_DESKTOP_KEYMAP).commandFor("Ctrl+D")).toBe("bookmarks.hotlist");
  });

  it("binds Ctrl+C, Ctrl+X and Ctrl+V to the clipboard commands", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    expect(keymap.commandFor(chordOf(press("KeyC", { key: "c", ctrlKey: true })) ?? "")).toBe(
      "clipboard.copy",
    );
    expect(keymap.commandFor("Ctrl+X")).toBe("clipboard.cut");
    expect(keymap.commandFor("Ctrl+V")).toBe("clipboard.paste");
  });

  it("opens the context menu with Shift+F10 and the ContextMenu key", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    expect(keymap.commandFor(chordOf(press("F10", { key: "F10", shiftKey: true })) ?? "")).toBe(
      "entry.contextMenu",
    );
    expect(keymap.commandFor(chordOf(press("ContextMenu", { key: "ContextMenu" })) ?? "")).toBe(
      "entry.contextMenu",
    );
  });

  it("avoids shortcuts browsers keep for themselves", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    for (const reserved of ["Ctrl+T", "Ctrl+W", "Ctrl+N", "Ctrl+Tab", "Meta+T", "Meta+W"]) {
      expect(keymap.commandFor(reserved)).toBeUndefined();
    }
  });

  it("lets user settings rebind and unbind commands and reports conflicts", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP, {
      "view.refresh": ["ctrl+r", "F9"],
      "tab.new": [],
      "view.toggleHidden": ["F9"],
      "panel.swap": ["Ctrl+Ctrl+U"],
    });
    expect(keymap.commandFor("Ctrl+R")).toBe("view.refresh");
    expect(keymap.commandFor("Alt+T")).toBeUndefined();
    expect(keymap.conflicts).toEqual([{ chord: "F9", commandIds: ["view.refresh", "view.toggleHidden"] }]);
    expect(keymap.commandFor("F9")).toBe("view.refresh");
    expect(keymap.invalid).toEqual([{ commandId: "panel.swap", chord: "Ctrl+Ctrl+U" }]);
  });

  it("lets only Escape through while typing in a text field", () => {
    expect(allowedInTextInput("Escape")).toBe(true);
    expect(allowedInTextInput("Enter")).toBe(false);
  });
});
