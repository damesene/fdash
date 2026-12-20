// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { ShortcutsDialog } from "./shortcuts-dialog.tsx";

afterEach(cleanup);

const commands = [
  { id: "entry.copy", title: "Copy" },
  { id: "clipboard.copy", title: "Copy to clipboard" },
  { id: "entry.rename", title: "Rename" },
];

function open(keymap: Record<string, string[]> = {}) {
  const onSave = vi.fn();
  renderWithApp(
    <ShortcutsDialog
      commands={commands}
      keymap={keymap}
      saving={false}
      onSave={onSave}
      onClose={() => undefined}
    />,
  );
  const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  const row = (title: string) => within(dialog).getByRole("group", { name: title });
  const press = (code: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
    fireEvent.keyDown(dialog.ownerDocument.activeElement ?? dialog, { code, key: "", ...mods });
  /** The chords a command's row shows. */
  const chords = (title: string) =>
    within(within(row(title)).getByRole("list", { name: "Keys" }))
      .queryAllByRole("listitem")
      .map((item) => item.textContent);
  return { dialog, row, press, onSave, chords };
}

describe("ShortcutsDialog", () => {
  it("records a chord, asks on a conflict, replaces it and saves the overrides", () => {
    const { dialog, row, press, onSave, chords } = open();
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    expect(chords("Copy")).toEqual(["F5"]);

    fireEvent.click(within(row("Copy")).getByRole("button", { name: "Add shortcut" }));
    expect(within(row("Copy")).getByRole("button", { name: "Press keys…" })).toBeTruthy();
    press("KeyC", { ctrlKey: true });
    expect(within(row("Copy")).getByRole("alert").textContent).toContain(
      "Ctrl+C is also used by Copy to clipboard.",
    );
    fireEvent.click(within(row("Copy")).getByRole("button", { name: "Replace" }));
    expect(chords("Copy to clipboard")).toEqual([]);
    expect(chords("Copy")).toEqual(["F5", "Ctrl+C"]);

    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({ "clipboard.copy": [], "entry.copy": ["F5", "Ctrl+C"] });
  });

  it("refuses a chord the browser keeps, removes and resets chords, and searches", () => {
    const { dialog, row, press, chords } = open({ "entry.copy": ["Ctrl+Shift+C"] });
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Add shortcut" }));
    press("KeyW", { ctrlKey: true });
    expect(within(row("Rename")).getByRole("alert").textContent).toContain("Ctrl+W is kept by the browser");
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Remove F2" }));
    expect(chords("Rename")).toEqual(["Shift+F6"]);

    fireEvent.click(within(row("Copy")).getByRole("button", { name: "Reset" }));
    expect(chords("Copy")).toEqual(["F5"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset all" }));
    expect(chords("Rename")).toEqual(["F2", "Shift+F6"]);

    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search commands or keys" }), {
      target: { value: "shift+f6" },
    });
    expect(row("Rename")).toBeTruthy();
    expect(within(dialog).getByRole("group", { name: "Files" })).toBeTruthy();
    expect(within(dialog).queryByRole("group", { name: "Copy" })).toBeNull();
    expect(within(dialog).queryByRole("group", { name: "Clipboard" })).toBeNull();
  });

  it("ignores and drops stored chords of commands that no longer exist (M4-3)", () => {
    const { dialog, row, press, onSave, chords } = open({
      "file.copyTo": ["F9"],
      "entry.copy": ["Ctrl+Shift+C"],
    });
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Add shortcut" }));
    press("F9");
    expect(within(row("Rename")).queryByRole("alert")).toBeNull();
    expect(chords("Rename")).toEqual(["F2", "Shift+F6", "F9"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      "entry.copy": ["Ctrl+Shift+C"],
      "entry.rename": ["F2", "Shift+F6", "F9"],
    });
  });
});
