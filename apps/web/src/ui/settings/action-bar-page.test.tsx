// @vitest-environment happy-dom
import {
  DEFAULT_ACTION_BAR_ORDER,
  ENABLED_MODULES,
  encodeActionBarOrder,
  reorderActionBar,
  sameActionBarOrder,
} from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../../test-support/render.tsx";
import { type ActionBarMove, ActionBarPage } from "./action-bar-page.tsx";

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

/** Gives each row of `list` a box by its place now (happy-dom lays nothing out), 40 px a row. */
function measureRows(list: HTMLElement): void {
  for (const row of within(list).getAllByRole("listitem"))
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => {
      const index = within(list).getAllByRole("listitem").indexOf(row);
      return new DOMRect(0, index * 40, 300, 40);
    });
}

/** Lets the list's zero-delay timers run (the keyboard sensor listens from one). */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Moves `item` with its handle and the keyboard: Space, `key` `times`, Space. */
async function moveWithKeys(
  list: HTMLElement,
  item: string,
  key: "ArrowUp" | "ArrowDown",
  times: number,
): Promise<void> {
  measureRows(list);
  const handle = within(list).getByRole("button", { name: `Move ${item}` });
  handle.focus();
  fireEvent.keyDown(handle, { code: "Space", key: " " });
  await settle();
  for (let step = 0; step < times; step += 1) {
    fireEvent.keyDown(list.ownerDocument, { code: key, key });
    await settle();
  }
  fireEvent.keyDown(list.ownerDocument, { code: "Space", key: " " });
  await settle();
}

function open(
  order = DEFAULT_ACTION_BAR_ORDER,
  hasDraft = false,
  plugins: { readonly offered: readonly string[]; readonly registered: readonly string[] } = {
    offered: [],
    registered: [],
  },
) {
  /** What each change leaves stored. */
  const onSave = vi.fn();
  const ends: ((stored: boolean) => void)[] = [];
  const onReset = vi.fn<() => void>();
  renderWithApp(
    <main>
      <ActionBarPage
        order={order}
        changed={!sameActionBarOrder(order, DEFAULT_ACTION_BAR_ORDER)}
        onReset={onReset}
        resetText="Reset to defaults"
        slots={{ browsing: 6, selection: 4 }}
        hasDraft={hasDraft}
        titleOf={(id) => TITLES[id] ?? id}
        iconOf={() => "command"}
        pluginCommandIds={plugins.offered}
        registered={(id) => !id.startsWith("plugin.") || plugins.registered.includes(id)}
        onSave={(move: ActionBarMove, onEnd) => {
          onSave(encodeActionBarOrder(move(order)));
          ends.push(onEnd);
        }}
      />
    </main>,
  );
  const page = screen.getByRole("main");
  const list = (name: string) => within(page).getByRole("list", { name });
  /** The list's rows and its marker line, in order. */
  const parts = (name: string) => withMarker(list(name));
  return { page, list, parts, onSave, onReset, ends };
}

describe("ActionBarPage", () => {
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

  it("starts each row with a handle named after the item; built-in items have no Remove", () => {
    const { list } = open();
    const rows = within(list("While browsing")).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getAllByRole("button")[0]?.getAttribute("aria-label"))).toEqual(
      rows.map((row) => `Move ${row.getAttribute("aria-label")}`),
    );
    expect(within(list("While browsing")).queryByRole("button", { name: "Remove Refresh" })).toBeNull();
  });

  it("moves Refresh to the end with the keyboard, saves the whole list, and resets to the defaults", async () => {
    const { page, list, parts, onSave } = open();
    const refresh = DEFAULT_ACTION_BAR_ORDER.browsing.indexOf("view.refresh");
    const steps = DEFAULT_ACTION_BAR_ORDER.browsing.length - 1 - refresh;
    await moveWithKeys(list("While browsing"), "Refresh", "ArrowDown", steps);
    expect(parts("While browsing").at(-1)).toBe("Refresh");
    expect(onSave).toHaveBeenCalledWith({
      browsing: reorderActionBar(DEFAULT_ACTION_BAR_ORDER, "browsing", refresh, 99).browsing,
      selection: [],
    });
    fireEvent.click(within(page).getByRole("button", { name: "Reset to defaults" }));
    expect(parts("While browsing")[refresh]).toBe("Refresh");
    expect(within(page).getByRole("button", { name: "Reset to defaults" })).toHaveProperty("disabled", true);
  });

  it("puts the user's own lists back", () => {
    const moved = reorderActionBar(DEFAULT_ACTION_BAR_ORDER, "selection", 0, 1);
    const { page, onReset } = open(moved);
    fireEvent.click(within(page).getByRole("button", { name: "Reset to defaults" }));
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("adds a plugin command under a list, moves it onto the bar, removes it and saves it with the list", async () => {
    const plugins = { offered: [UNPACK, SHA], registered: [UNPACK, SHA] };
    const { page, list, parts, onSave } = open(DEFAULT_ACTION_BAR_ORDER, false, plugins);
    const offers = () => within(page).getAllByRole("list", { name: "Plugin commands you can add" });
    // Each mode offers both commands; built-in commands have no Remove button.
    expect(offers()).toHaveLength(2);
    expect(within(list("While browsing")).queryByRole("button", { name: "Remove Refresh" })).toBeNull();
    fireEvent.click(within(offers()[0] as HTMLElement).getByRole("button", { name: "Add Unpack here" }));
    expect(parts("While browsing").at(-1)).toBe("Unpack here");
    expect(within(offers()[0] as HTMLElement).queryByRole("button", { name: "Add Unpack here" })).toBeNull();
    await moveWithKeys(
      list("While browsing"),
      "Unpack here",
      "ArrowUp",
      DEFAULT_ACTION_BAR_ORDER.browsing.length,
    );
    expect(parts("While browsing")[0]).toBe("Unpack here");
    expect(onSave).toHaveBeenLastCalledWith({
      browsing: [UNPACK, ...DEFAULT_ACTION_BAR_ORDER.browsing],
      selection: [],
    });
    fireEvent.click(within(list("While browsing")).getByRole("button", { name: "Remove Unpack here" }));
    expect(parts("While browsing")).not.toContain("Unpack here");
  });

  it("shows no order that could not be stored, and loses none that another one followed", () => {
    const plugins = { offered: [UNPACK, SHA], registered: [UNPACK, SHA] };
    const { page, parts, onSave, ends } = open(DEFAULT_ACTION_BAR_ORDER, false, plugins);
    const add = (name: string) =>
      fireEvent.click(within(page).getAllByRole("button", { name })[0] as HTMLElement);
    add("Add Unpack here");
    add("Add SHA-256");
    const both = [...DEFAULT_ACTION_BAR_ORDER.browsing, UNPACK, SHA];
    expect(onSave).toHaveBeenLastCalledWith({ browsing: both, selection: [] });
    act(() => ends[0]?.(false));
    expect(parts("While browsing").slice(-2)).toEqual(["Unpack here", "SHA-256"]);
    act(() => ends[1]?.(false));
    expect(parts("While browsing")).not.toContain("Unpack here");
    expect(parts("While browsing")).not.toContain("SHA-256");
  });

  it("hides the command of a disabled plugin but keeps it in the saved list at its place", async () => {
    const order = { ...DEFAULT_ACTION_BAR_ORDER, browsing: [UNPACK, ...DEFAULT_ACTION_BAR_ORDER.browsing] };
    const { list, parts, onSave } = open(order, false, { offered: [SHA], registered: [SHA] });
    expect(parts("While browsing")).not.toContain("Unpack here");
    await moveWithKeys(list("While browsing"), "New folder", "ArrowUp", 1);
    const browsing = [...order.browsing];
    // New folder and Paste traded places among the shown items; Unpack kept the first place.
    browsing.splice(1, 2, "folder.create", "clipboard.paste");
    expect(onSave).toHaveBeenCalledWith({ browsing, selection: [] });
  });
});
