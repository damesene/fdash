import { describe, expect, it } from "vitest";
import type { KeyEventLike } from "../ports/platform.ts";
import { keyPressAction } from "./key-press.ts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "./keymap.ts";

const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);

const press = (
  code: string,
  key: string,
  focus: KeyEventLike["focus"] = "list",
  mods: Partial<Pick<KeyEventLike, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">> = {},
  keys = keymap,
  isEnabled: (commandId: string) => boolean = () => true,
  kindKeys?: ReadonlyMap<string, string>,
) =>
  keyPressAction(
    {
      code,
      key,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
      defaultPrevented: false,
      focus,
      ...mods,
    },
    keys,
    isEnabled,
    kindKeys,
  );

describe("what a key press does", () => {
  it("inverts the selection with * in a file list, from Shift+8 or the numpad", () => {
    expect(press("Digit8", "*", "list", { shiftKey: true })).toEqual({
      kind: "command",
      commandId: "selection.invert",
    });
    expect(press("NumpadMultiply", "*")).toEqual({ kind: "command", commandId: "selection.invert" });
    expect(press("NumpadMultiply", "*", "page")).toEqual({ kind: "command", commandId: "selection.invert" });
  });

  it("clears the selection with / in a file list, from the numpad or wherever the layout has it", () => {
    const clear = { kind: "command", commandId: "selection.clear" };
    expect(press("Slash", "/")).toEqual(clear);
    expect(press("NumpadDivide", "/")).toEqual(clear);
    // Czech: Shift and the key right of P.
    expect(press("BracketLeft", "/", "list", { shiftKey: true })).toEqual(clear);
    expect(press("", "/")).toEqual(clear);
    expect(press("Slash", "/", "page")).toEqual(clear);
    // Never typed text, which would open the filter, also while the command could not run.
    expect(press("Slash", "/", "list", {}, keymap, () => false)).toEqual(clear);
    expect(press("Slash", "/", "control")).toEqual({ kind: "ignore" });
  });

  it("types *, / and every other character in a text field (the filter input), taking no key", () => {
    expect(press("NumpadMultiply", "*", "text")).toEqual({ kind: "ignore" });
    expect(press("NumpadDivide", "/", "text")).toEqual({ kind: "ignore" });
    expect(press("", "/", "text")).toEqual({ kind: "ignore" });
    expect(press("KeyA", "a", "text")).toEqual({ kind: "ignore" });
  });

  it("makes other printable characters in a file list typed text (type to filter)", () => {
    expect(press("KeyM", "m")).toEqual({ kind: "type", text: "m" });
    expect(press("KeyM", "M", "list", { shiftKey: true })).toEqual({ kind: "type", text: "M" });
    expect(press("Digit7", "ý")).toEqual({ kind: "type", text: "ý" });
    // Space selects; Ctrl+A selects all; keys with Ctrl are never text.
    expect(press("Space", " ")).toEqual({ kind: "command", commandId: "selection.toggleAndDown" });
    expect(press("KeyA", "a", "list", { ctrlKey: true })).toEqual({
      kind: "command",
      commandId: "selection.all",
    });
    expect(press("KeyQ", "q", "list", { ctrlKey: true })).toEqual({ kind: "ignore" });
  });

  it("runs what Escape is bound to outside dialogs, leaving it to the browser while that cannot run", () => {
    const keys = buildKeymap({ "test.close": ["Escape"] });
    for (const focus of ["list", "page", "control", "text"] as const) {
      for (const code of ["Escape", ""]) {
        expect(press(code, "Escape", focus, {}, keys)).toEqual({ kind: "command", commandId: "test.close" });
        expect(press(code, "Escape", focus, {}, keys, () => false)).toEqual({ kind: "ignore" });
      }
    }
    expect(press("Escape", "Escape", "dialog", {}, keys)).toEqual({ kind: "ignore" });
    expect(press("Escape", "Escape", "panel", {}, keys)).toEqual({ kind: "ignore" });
  });

  it("keeps the marks on Escape, unless stored settings bind Clear selection to it", () => {
    expect(keymap.commandFor("Escape")).not.toBe("selection.clear");
    const stored = buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "selection.clear": ["Escape"] });
    expect(press("Escape", "Escape", "list", {}, stored)).toEqual({
      kind: "command",
      commandId: "selection.clear",
    });
  });

  it("takes a press without a code (a macro key) by its key, like the key itself", () => {
    expect(press("", "Enter")).toEqual({ kind: "command", commandId: "entry.open" });
    expect(press("", "Enter", "control")).toEqual({ kind: "ignore" });
    expect(press("", "Enter", "text")).toEqual({ kind: "ignore" });
    expect(press("", " ")).toEqual({ kind: "command", commandId: "selection.toggleAndDown" });
    expect(press("", "a", "list", { ctrlKey: true })).toEqual({
      kind: "command",
      commandId: "selection.all",
    });
    expect(press("", "F5", "control")).toEqual({ kind: "command", commandId: "entry.copy" });
    expect(press("", "F5", "dialog")).toEqual({ kind: "block" });
    expect(press("", "Shift", "list", { shiftKey: true })).toEqual({ kind: "ignore" });
  });

  it("types the character of a press without a code, also one that has no chord", () => {
    expect(press("", "m")).toEqual({ kind: "type", text: "m" });
    expect(press("", "ě")).toEqual({ kind: "type", text: "ě" });
    expect(press("", "*")).toEqual({ kind: "command", commandId: "selection.invert" });
    for (const focus of ["text", "control", "dialog", "panel"] as const) {
      expect(press("", "ě", focus)).toEqual({ kind: "ignore" });
    }
    expect(press("", "ě", "list", { ctrlKey: true })).toEqual({ kind: "ignore" });
  });

  it("opens the entry with the numpad's Enter too", () => {
    expect(press("NumpadEnter", "Enter")).toEqual({ kind: "command", commandId: "entry.open" });
    expect(press("NumpadEnter", "Enter", "control")).toEqual({ kind: "ignore" });
  });

  it("leaves plain keys to other controls and keeps bound function keys from the browser in dialogs", () => {
    expect(press("KeyM", "m", "control")).toEqual({ kind: "ignore" });
    expect(press("NumpadMultiply", "*", "control")).toEqual({ kind: "ignore" });
    expect(press("F5", "F5", "dialog")).toEqual({ kind: "block" });
    expect(press("KeyM", "m", "dialog")).toEqual({ kind: "ignore" });
    expect(press("F5", "F5", "control")).toEqual({ kind: "command", commandId: "entry.copy" });
  });

  it("runs only the jobs panel's own commands in a key panel, like a dialog otherwise (m6-accessibility item 1)", () => {
    expect(press("KeyJ", "j", "panel", { altKey: true })).toEqual({
      kind: "command",
      commandId: "jobs.toggle",
    });
    expect(press("KeyJ", "j", "dialog", { altKey: true })).toEqual({ kind: "ignore" });
    expect(press("F8", "F8", "panel")).toEqual({ kind: "block" });
    expect(press("Escape", "Escape", "panel")).toEqual({ kind: "ignore" });
    expect(press("ArrowDown", "ArrowDown", "panel")).toEqual({ kind: "ignore" });
  });

  it("gives keys the meaning the active tab's kind has for them, but in dialogs and text fields", () => {
    const kindKeys = new Map([
      ["Escape", "viewer.close"],
      ["F3", "viewer.back"],
    ]);
    const inViewer = (code: string, focus: KeyEventLike["focus"]) =>
      press(code, code, focus, {}, keymap, () => true, kindKeys);
    for (const focus of ["control", "page", "list"] as const) {
      expect(inViewer("Escape", focus)).toEqual({ kind: "command", commandId: "viewer.close" });
      expect(inViewer("F3", focus)).toEqual({ kind: "command", commandId: "viewer.back" });
      expect(inViewer("F8", focus)).toEqual({ kind: "command", commandId: "entry.delete" });
    }
    // "Open with" over the viewer keeps its own Escape, and so does a path being typed.
    expect(inViewer("Escape", "dialog")).toEqual({ kind: "ignore" });
    expect(inViewer("F3", "dialog")).toEqual({ kind: "block" });
    expect(inViewer("Escape", "text")).not.toEqual({ kind: "command", commandId: "viewer.close" });
  });

  it("switches panels from the buttons that are walked, whose other plain keys are their own", () => {
    const other = { kind: "command", commandId: "panel.focusOther" };
    expect(press("Tab", "Tab", "buttons")).toEqual(other);
    expect(press("Tab", "Tab", "buttons", { shiftKey: true })).toEqual(other);
    for (const [code, key] of [
      ["Enter", "Enter"],
      ["Space", " "],
      ["KeyA", "a"],
    ] as const)
      expect(press(code, key, "buttons")).toEqual({ kind: "ignore" });
  });

  it("leaves Tab to the browser while the panel switch cannot run, the single layout (m6-accessibility item 9)", () => {
    const event = {
      code: "Tab",
      key: "Tab",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
      defaultPrevented: false,
      focus: "list" as const,
    };
    expect(keyPressAction(event, keymap, () => true)).toEqual({
      kind: "command",
      commandId: "panel.focusOther",
    });
    expect(keyPressAction(event, keymap, () => false)).toEqual({ kind: "ignore" });
    // Backwards is the same (owner decision 2026-12-25).
    const back = { ...event, shiftKey: true };
    expect(keyPressAction(back, keymap)).toEqual({ kind: "command", commandId: "panel.focusOther" });
    expect(keyPressAction(back, keymap, () => false)).toEqual({ kind: "ignore" });
    // A tab of a kind that wants the key gets it wherever the focus is, but not where the command cannot run.
    const own = new Map([["Tab", "panel.focusOther"]]);
    const inHeader = { ...event, focus: "control" as const };
    expect(keyPressAction(inHeader, keymap, () => true, own).kind).toBe("command");
    expect(keyPressAction(inHeader, keymap, () => false, own)).toEqual({ kind: "ignore" });
    expect(keyPressAction(inHeader, keymap)).toEqual({ kind: "ignore" });
    // Other keys still take their command when it is disabled: a function key never reaches the browser.
    expect(keyPressAction({ ...event, code: "F5", key: "F5" }, keymap, () => false)).toEqual({
      kind: "command",
      commandId: "entry.copy",
    });
  });
});
