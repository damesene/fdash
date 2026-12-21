// @vitest-environment happy-dom
import { DEFAULT_ACTION_BAR_ORDER, ENABLED_MODULES, reorderActionBar } from "@fdash/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { ActionBarDialog } from "./action-bar-dialog.tsx";

afterEach(cleanup);

const TITLES: Readonly<Record<string, string>> = {
  "view.toggleHidden": "Show hidden files",
  "folder.create": "New folder",
  "view.refresh": "Refresh",
  "view.sortMenu": "Sort",
  "selection.all": "Select all",
  "clipboard.paste": "Paste",
  "clipboard.copy": "Copy to clipboard",
  "plugin.zip.extractHere": "Unpack here",
  "plugin.checksum.sha256": "SHA-256",
};

const UNPACK = "plugin.zip.extractHere";
const SHA = "plugin.checksum.sha256";

/** The rows' names in order, with "---" where the marker line is (before the first row it precedes). */
function withMarker(list: HTMLElement): (string | null)[] {
  const separator = within(list).getByRole("separator");
  const names: (string | null)[] = [];
  let marked = false;
  for (const row of within(list).getAllByRole("listitem")) {
    if (!marked && row.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_PRECEDING) {
      names.push("---");
      marked = true;
    }
    names.push(row.getAttribute("aria-label"));
  }
  return marked ? names : [...names, "---"];
}

function open(
  order = DEFAULT_ACTION_BAR_ORDER,
  hasDraft = false,
  plugins: { readonly offered: readonly string[]; readonly registered: readonly string[] } = {
    offered: [],
    registered: [],
  },
) {
  const onSave = vi.fn();
  renderWithApp(
    <ActionBarDialog
      order={order}
      slots={{ browsing: 6, selection: 4 }}
      hasDraft={hasDraft}
      titleOf={(id) => TITLES[id] ?? id}
      iconOf={() => "command"}
      pluginCommandIds={plugins.offered}
      registered={(id) => !id.startsWith("plugin.") || plugins.registered.includes(id)}
      saving={false}
      onSave={onSave}
      onClose={() => undefined}
    />,
  );
  const dialog = screen.getByRole("dialog", { name: "Action bar" });
  const list = (name: string) => within(dialog).getByRole("list", { name });
  /** The list's rows and its marker line, in order. */
  const parts = (name: string) => withMarker(list(name));
  return { dialog, list, parts, onSave };
}

describe("ActionBarDialog", () => {
  it("lists both modes with the marker after the icons this screen shows; Paste takes no slot without a draft", () => {
    const { parts } = open();
    // Feature modules' entries (each module tests its own place) are left out.
    const core = parts("While browsing").filter(
      (part) => !ENABLED_MODULES.actionBar.some((entry) => entry.commandId === part),
    );
    expect(core.slice(0, 5)).toEqual(["Paste", "New folder", "Select all", "Sort", "Refresh"]);
    expect(parts("While browsing").indexOf("---")).toBe(6);
    // Show hidden files is only in More by default (owner decision 2026-12-20, M4-31).
    expect(parts("While browsing").at(-1)).toBe("Show hidden files");
    cleanup();
    const withDraft = open(DEFAULT_ACTION_BAR_ORDER, true);
    expect(withDraft.parts("While browsing").indexOf("---")).toBe(5);
    expect(withDraft.parts("In selection mode").indexOf("---")).toBe(3);
  });

  it("moves Refresh to the end, saves the whole list, and resets to the defaults", () => {
    const { dialog, list, parts, onSave } = open();
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    const refresh = DEFAULT_ACTION_BAR_ORDER.browsing.indexOf("view.refresh");
    const steps = DEFAULT_ACTION_BAR_ORDER.browsing.length - 1 - refresh;
    for (let step = 0; step < steps; step += 1)
      fireEvent.click(within(list("While browsing")).getByRole("button", { name: "Move Refresh down" }));
    expect(parts("While browsing").at(-1)).toBe("Refresh");
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({
      browsing: reorderActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", refresh, 99).browsing,
      selection: [],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to defaults" }));
    expect(parts("While browsing")[refresh]).toBe("Refresh");
    expect(within(dialog).getByRole("button", { name: "Reset to defaults" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("stores a list put back in the default order as empty", () => {
    const moved = reorderActionBar(DEFAULT_ACTION_BAR_ORDER, "selection", 0, 1);
    const { dialog, onSave } = open(moved);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to defaults" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ browsing: [], selection: [] });
  });

  it("adds a plugin command under a list, moves it onto the bar, removes it and saves it with the list", () => {
    const plugins = { offered: [UNPACK, SHA], registered: [UNPACK, SHA] };
    const { dialog, list, parts, onSave } = open(DEFAULT_ACTION_BAR_ORDER, false, plugins);
    const offers = () => within(dialog).getAllByRole("list", { name: "Plugin commands you can add" });
    // Each mode offers both commands; built-in commands have no Remove button.
    expect(offers()).toHaveLength(2);
    expect(within(list("While browsing")).queryByRole("button", { name: "Remove Refresh" })).toBeNull();
    fireEvent.click(within(offers()[0] as HTMLElement).getByRole("button", { name: "Add Unpack here" }));
    expect(parts("While browsing").at(-1)).toBe("Unpack here");
    expect(within(offers()[0] as HTMLElement).queryByRole("button", { name: "Add Unpack here" })).toBeNull();
    const steps = DEFAULT_ACTION_BAR_ORDER.browsing.length;
    for (let step = 0; step < steps; step += 1)
      fireEvent.click(within(list("While browsing")).getByRole("button", { name: "Move Unpack here up" }));
    expect(parts("While browsing")[0]).toBe("Unpack here");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      browsing: [UNPACK, ...DEFAULT_ACTION_BAR_ORDER.browsing],
      selection: [],
    });
    fireEvent.click(within(list("While browsing")).getByRole("button", { name: "Remove Unpack here" }));
    expect(parts("While browsing")).not.toContain("Unpack here");
  });

  it("hides the command of a disabled plugin but keeps it in the saved list at its place", () => {
    const order = { ...DEFAULT_ACTION_BAR_ORDER, browsing: [UNPACK, ...DEFAULT_ACTION_BAR_ORDER.browsing] };
    const { dialog, list, parts, onSave } = open(order, false, { offered: [SHA], registered: [SHA] });
    expect(parts("While browsing")).not.toContain("Unpack here");
    fireEvent.click(within(list("While browsing")).getByRole("button", { name: "Move New folder up" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const browsing = [...order.browsing];
    // New folder and Paste traded places among the shown items; Unpack kept the first place.
    browsing.splice(1, 2, "folder.create", "clipboard.paste");
    expect(onSave).toHaveBeenCalledWith({ browsing, selection: [] });
  });
});
