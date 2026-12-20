// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ActionBar } from "./action-bar.tsx";
import { ClipboardBar } from "./clipboard-bar.tsx";
import { TabStrip } from "./tab-strip.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(cleanup);

describe("ClipboardBar", () => {
  it("lists each draft as a group with Paste and Clear, and is absent without drafts", () => {
    const events: string[] = [];
    const props = {
      label: "Clipboard",
      pasteLabel: "Paste",
      clearLabel: "Clear",
      onPaste: (id: string) => void events.push(`paste ${id}`),
      onClear: (id: string) => void events.push(`clear ${id}`),
    };
    const { rerender } = render(
      <ClipboardBar
        {...props}
        drafts={[
          { id: "d1", title: "Copy: a.txt", canPaste: true },
          { id: "d2", title: "Cut: b.txt", canPaste: false },
        ]}
      />,
    );
    const bar = screen.getByRole("region", { name: "Clipboard" });
    fireEvent.click(
      within(within(bar).getByRole("group", { name: "Copy: a.txt" })).getByRole("button", { name: "Paste" }),
    );
    const cut = within(bar).getByRole("group", { name: "Cut: b.txt" });
    expect(within(cut).getByRole("button", { name: "Paste" })).toHaveProperty("disabled", true);
    fireEvent.click(within(cut).getByRole("button", { name: "Clear" }));
    expect(events).toEqual(["paste d1", "clear d2"]);
    rerender(<ClipboardBar {...props} drafts={[]} />);
    expect(screen.queryByRole("region", { name: "Clipboard" })).toBeNull();
  });
});

describe("ActionBar", () => {
  it("offers its buttons, marks menus and reports the key pressed", () => {
    const pressed: string[] = [];
    render(
      <ActionBar
        label="Actions"
        buttons={[
          { key: "entry.copy", label: "Copy", icon: "copy", enabled: true },
          { key: "entry.delete", label: "Delete", icon: "delete", enabled: false },
          { key: "menu:more", label: "More", icon: "more", enabled: true, menu: true },
        ]}
        onSelect={(key) => pressed.push(key)}
      />,
    );
    const bar = screen.getByRole("toolbar", { name: "Actions" });
    expect(within(bar).getByRole("button", { name: "Delete" })).toHaveProperty("disabled", true);
    expect(within(bar).getByRole("button", { name: "More" }).getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(within(bar).getByRole("button", { name: "Copy" }));
    fireEvent.click(within(bar).getByRole("button", { name: "More" }));
    expect(pressed).toEqual(["entry.copy", "menu:more"]);
  });

  it("starts with Done and the selected count and size in selection mode", () => {
    const pressed: string[] = [];
    render(
      <ActionBar
        label="Actions"
        buttons={[{ key: "entry.delete", label: "Delete", icon: "delete", enabled: true }]}
        onSelect={(key) => pressed.push(key)}
        selection={{
          doneLabel: "Done",
          count: "3",
          size: "20.0 MiB",
          menuLabel: "3 selected, 20.0 MiB: selection",
          onDone: () => pressed.push("done"),
          onMenu: () => pressed.push("menu"),
        }}
      />,
    );
    const bar = screen.getByRole("toolbar", { name: "Actions" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Done", "3 selected, 20.0 MiB: selection", "Delete"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Done" }));
    fireEvent.click(within(bar).getByRole("button", { name: "3 selected, 20.0 MiB: selection" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Delete" }));
    expect(pressed).toEqual(["done", "menu", "entry.delete"]);
  });
});

describe("TabStrip (M4)", () => {
  it("reports presses and right-clicks on a tab, and passes each tab's element", () => {
    const events: string[] = [];
    const elements = new Map<string, unknown>();
    render(
      <TabStrip
        label="Tabs"
        tabs={[
          { id: "a", title: "src", locked: false },
          { id: "b", title: "Roots", locked: false, separatorBefore: true },
        ]}
        activeTabId="a"
        lockedLabel="locked"
        newTabLabel="New tab"
        onActivate={(id) => events.push(`activate ${id}`)}
        onNewTab={() => events.push("new")}
        onTabPress={(id) => events.push(`press ${id}`)}
        onTabMenu={(id) => events.push(`menu ${id}`)}
        tabRef={(id, element) => elements.set(id, element)}
      />,
    );
    const roots = screen.getByRole("tab", { name: "Roots" });
    fireEvent.pointerDown(roots);
    fireEvent.contextMenu(roots);
    expect(events).toEqual(["press b", "menu b"]);
    expect(elements.get("b")).toBe(roots);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["src", "Roots"]);
  });

  it("reports a press on the New tab button or blank strip space as no tab (W-6)", () => {
    const pressed: (string | null)[] = [];
    render(
      <TabStrip
        label="Tabs"
        tabs={[{ id: "a", title: "src", locked: false }]}
        activeTabId="a"
        lockedLabel="locked"
        newTabLabel="New tab"
        onActivate={() => undefined}
        onNewTab={() => undefined}
        onTabPress={(id) => pressed.push(id)}
      />,
    );
    fireEvent.pointerDown(screen.getByRole("tab", { name: "src" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "New tab" }));
    fireEvent.pointerDown(screen.getByRole("tablist", { name: "Tabs" }));
    expect(pressed).toEqual(["a", null, null]);
  });
});
