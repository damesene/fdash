import { KeyChordSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  canonicalChord,
  characterOf,
  chordOf,
  isCharacterChord,
  isTypingKey,
  type KeyInput,
} from "./chord.ts";
import {
  allowedInTextInput,
  buildKeymap,
  DEFAULT_DESKTOP_KEYMAP,
  keymapOf,
  knownOverrides,
} from "./keymap.ts";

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

  it("fall back to the key typed when a press has no code", () => {
    expect(chordOf(press("", { key: "Enter" }))).toBe("Enter");
    expect(chordOf(press("", { key: "K", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(chordOf(press("", { key: "3", altKey: true }))).toBe("Alt+3");
    expect(chordOf(press("", { key: "Control", ctrlKey: true }))).toBeNull();
    expect(chordOf(press("", { key: "ě" }))).toBeNull();
  });

  it("canonicalise what people write and reject repeated modifiers", () => {
    expect(canonicalChord("shift+ctrl+a")).toBe("Ctrl+Shift+A");
    expect(canonicalChord("Alt+Alt+X")).toBeNull();
    expect(canonicalChord("Ctrl+")).toBeNull();
    expect(canonicalChord("Ctrl+Kye")).toBeNull();
    expect(canonicalChord("alt+arrowup")).toBeNull();
    expect(canonicalChord("Alt+ArrowUp")).toBe("Alt+ArrowUp");
  });

  it("keep character bindings such as * as they are, matched on the character typed", () => {
    expect(canonicalChord("*")).toBe("*");
    expect(canonicalChord("+")).toBe("+");
    expect(isCharacterChord("a")).toBe(false);
    expect(isCharacterChord("8")).toBe(false);
    expect(isCharacterChord(" ")).toBe(false);
    expect(isCharacterChord("**")).toBe(false);
    // Shift+8 on a US keyboard and the numpad's key type the same character.
    expect(characterOf(press("Digit8", { key: "*", shiftKey: true }))).toBe("*");
    expect(characterOf(press("NumpadMultiply", { key: "*" }))).toBe("*");
    expect(characterOf(press("Digit8", { key: "*", ctrlKey: true }))).toBeNull();
    expect(characterOf(press("KeyA", { key: "a" }))).toBeNull();
    expect(buildKeymap(DEFAULT_DESKTOP_KEYMAP).commandFor("*")).toBe("selection.invert");
    expect(buildKeymap(DEFAULT_DESKTOP_KEYMAP).commandFor("/")).toBe("selection.clear");
  });

  it("tell typing (type to filter) apart from shortcuts", () => {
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

  it("opens the places view with Alt+B", () => {
    expect(buildKeymap(DEFAULT_DESKTOP_KEYMAP).commandFor("Alt+B")).toBe("places.show");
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

  it("keeps a key the user gave to a command from another command's default, and reports both", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "view.refresh": ["NumpadEnter"] });
    expect(keymap.commandFor("NumpadEnter")).toBe("view.refresh");
    expect(keymap.commandFor("Enter")).toBe("entry.open");
    expect(keymap.conflicts).toEqual([{ chord: "NumpadEnter", commandIds: ["view.refresh", "entry.open"] }]);
  });

  it("of a window with few commands leaves the keys of the others to the browser", () => {
    const keymap = keymapOf(buildKeymap(DEFAULT_DESKTOP_KEYMAP), (id) => id === "tab.close");
    expect([keymap.commandFor("F5"), keymap.bound.has("F5")]).toEqual([undefined, false]);
    expect([...keymap.bound.values()]).toContain("tab.close");
    // Its viewer still finds the key that opened it.
    expect(keymap.chordsOf("entry.view")).toEqual(["F3"]);
  });

  it("lets only Escape through while typing in a text field", () => {
    expect(allowedInTextInput("Escape")).toBe(true);
    expect(allowedInTextInput("Enter")).toBe(false);
  });

  it("drops stored overrides of commands that no longer exist, keeping registered ones (M4-3)", () => {
    const stored = { "file.copyTo": ["F5"], "entry.copy": ["Ctrl+F5"], "plugin.x.run": ["Ctrl+F6"] };
    const known = knownOverrides(DEFAULT_DESKTOP_KEYMAP, stored, (id) => id === "plugin.x.run");
    expect(known).toEqual({ "entry.copy": ["Ctrl+F5"], "plugin.x.run": ["Ctrl+F6"] });
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "a.removed": ["F7"], ...known });
    expect(keymap.commandFor("F7")).toBe("a.removed");
    const live = buildKeymap(
      DEFAULT_DESKTOP_KEYMAP,
      knownOverrides(DEFAULT_DESKTOP_KEYMAP, { "a.removed": ["F7"] }, () => false),
    );
    expect(live.commandFor("F7")).toBe("folder.create");
    expect(live.conflicts).toEqual([]);
  });
});
