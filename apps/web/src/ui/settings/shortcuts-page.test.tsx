// @vitest-environment happy-dom
import { DEFAULT_DESKTOP_KEYMAP, type KeymapIn } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../../test-support/render.tsx";
import { ShortcutsPage } from "./shortcuts-page.tsx";

afterEach(cleanup);

const scope = { target: "everywhere", show: () => undefined } as const;
/** The keys of Everywhere with these changed. */
const withKeys = (overrides: Record<string, string[]> = {}): KeymapIn => ({
  base: DEFAULT_DESKTOP_KEYMAP,
  overrides,
  phone: {},
});

const commands = [
  { id: "entry.copy", title: "Copy" },
  { id: "clipboard.copy", title: "Copy to clipboard" },
  { id: "entry.rename", title: "Rename" },
];

function open(keymap: Record<string, string[]> = {}) {
  const onSave = vi.fn();
  renderWithApp(
    <main>
      <ShortcutsPage commands={commands} keymap={withKeys(keymap)} scope={scope} onSave={onSave} />
    </main>,
  );
  const page = screen.getByRole("main");
  const row = (title: string) => within(page).getByRole("group", { name: title });
  const press = (code: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
    fireEvent.keyDown(page.ownerDocument.activeElement ?? page, { code, key: "", ...mods });
  /** The chords a command's row shows. */
  const chords = (title: string) =>
    within(within(row(title)).getByRole("list", { name: "Keys" }))
      .queryAllByRole("listitem")
      .map((item) => item.textContent);
  return { page, row, press, onSave, chords };
}

describe("ShortcutsPage", () => {
  it("records a chord, asks on a conflict, and saves the overrides at once when it is replaced", () => {
    const { row, press, onSave, chords } = open();
    expect(onSave).not.toHaveBeenCalled();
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

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledWith({ "clipboard.copy": [], "entry.copy": ["F5", "Ctrl+C"] });
  });

  it("refuses a chord the browser keeps, removes and resets chords, and shows only what a search found", () => {
    const { page, row, press, chords } = open({ "entry.copy": ["Ctrl+Shift+C"] });
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Add shortcut" }));
    press("KeyW", { ctrlKey: true });
    expect(within(row("Rename")).getByRole("alert").textContent).toContain("Ctrl+W is kept by the browser");
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Remove F2" }));
    expect(chords("Rename")).toEqual(["Shift+F6"]);

    fireEvent.click(within(row("Copy")).getByRole("button", { name: "Reset Copy to the default" }));
    expect(chords("Copy")).toEqual(["F5"]);
    fireEvent.click(within(page).getByRole("button", { name: "Reset all" }));
    expect(chords("Rename")).toEqual(["F2", "Shift+F6"]);

    cleanup();
    renderWithApp(
      <ShortcutsPage
        commands={commands}
        keymap={withKeys()}
        scope={scope}
        onSave={() => undefined}
        only={new Map([["entry.rename", { start: 0, end: 6 }]])}
      />,
    );
    expect(
      within(screen.getByRole("region", { name: "Keyboard shortcuts › Files" })).getAllByRole("group"),
    ).toHaveLength(1);
    expect(screen.getByRole("group", { name: "Rename" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Clipboard/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset all" })).toBeNull();
  });

  it("ignores stored chords of commands that do not exist now and leaves them alone (M4-3)", () => {
    const { row, press, onSave, chords } = open({
      "file.copyTo": ["F9"],
      "entry.copy": ["Ctrl+Shift+C"],
    });
    fireEvent.click(within(row("Rename")).getByRole("button", { name: "Add shortcut" }));
    press("F9");
    expect(within(row("Rename")).queryByRole("alert")).toBeNull();
    expect(chords("Rename")).toEqual(["F2", "Shift+F6", "F9"]);
    expect(onSave).toHaveBeenCalledWith({ "entry.rename": ["F2", "Shift+F6", "F9"] });
  });

  it("puts one command back alone, and all of them without naming any", () => {
    const { page, row, onSave } = open({ "entry.copy": ["Ctrl+Shift+C"], "entry.rename": ["F9"] });
    fireEvent.click(within(row("Copy")).getByRole("button", { name: /^Reset Copy/ }));
    expect(onSave).toHaveBeenLastCalledWith({ "entry.copy": null });
    fireEvent.click(within(page).getByRole("button", { name: "Reset all" }));
    expect(onSave).toHaveBeenLastCalledWith(null);
  });

  it("follows keys that were changed elsewhere, and not what it saved itself", () => {
    const page = (keymap: Record<string, string[]>) => (
      <ShortcutsPage commands={commands} keymap={withKeys(keymap)} scope={scope} onSave={() => undefined} />
    );
    const { rerender } = renderWithApp(page({}));
    const copy = () => within(screen.getByRole("group", { name: "Copy" }));
    fireEvent.click(copy().getByRole("button", { name: "Remove F5" }));
    fireEvent.click(copy().getByRole("button", { name: "Add shortcut" }));
    rerender(page({ "entry.copy": [] }));
    // The recording goes on: the page did not start again.
    expect(copy().getByRole("button", { name: "Press keys…" })).toBeTruthy();
    rerender(page({ "entry.copy": ["F9"] }));
    expect(copy().getByRole("button", { name: "Remove F9" })).toBeTruthy();
  });
});
