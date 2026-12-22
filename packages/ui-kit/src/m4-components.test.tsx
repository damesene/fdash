// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionBar } from "./action-bar.tsx";
import { TabStrip } from "./tab-strip.tsx";
import { UiRoot } from "./ui-root.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ActionBar", () => {
  it("offers its buttons, marks menus and reports the key pressed", () => {
    const pressed: string[] = [];
    render(
      <ActionBar
        label="Actions"
        buttons={[
          { id: "entry.copy", label: "Copy", icon: "copy", enabled: true },
          { id: "entry.delete", label: "Delete", icon: "delete", enabled: false },
          { id: "menu:more", label: "More", icon: "more", enabled: true, menu: true },
        ]}
        onSelect={(key) => pressed.push(key)}
      />,
    );
    const bar = screen.getByRole("toolbar", { name: "Actions" });
    expect(within(bar).getByRole("button", { name: "Delete" })).toHaveProperty("disabled", true);
    // A mouse opens More as a menu popup (M4-28); a finger gets a sheet (see below).
    expect(within(bar).getByRole("button", { name: "More" }).getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(within(bar).getByRole("button", { name: "Copy" }));
    fireEvent.click(within(bar).getByRole("button", { name: "More" }));
    expect(pressed).toEqual(["entry.copy", "menu:more"]);
  });

  it("announces a dialog for its menus on touch, where they open as a bottom sheet (M4-28)", () => {
    render(
      <UiRoot input="coarse" theme="system">
        <ActionBar
          label="Actions"
          buttons={[{ id: "menu:more", label: "More", icon: "more", enabled: true, menu: true }]}
          onSelect={() => undefined}
          selection={{
            doneLabel: "Done",
            count: "1",
            size: "3 B",
            menuLabel: "1 selected",
            onDone: () => undefined,
            onMenu: () => undefined,
          }}
        />
      </UiRoot>,
    );
    const bar = screen.getByRole("toolbar", { name: "Actions" });
    expect(within(bar).getByRole("button", { name: "More" }).getAttribute("aria-haspopup")).toBe("dialog");
    expect(within(bar).getByRole("button", { name: "1 selected" }).getAttribute("aria-haspopup")).toBe(
      "dialog",
    );
  });

  it("starts with Done and the selected count and size in selection mode", () => {
    const pressed: string[] = [];
    render(
      <ActionBar
        label="Actions"
        buttons={[{ id: "entry.delete", label: "Delete", icon: "delete", enabled: true }]}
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

describe("ActionBar slots", () => {
  const selection = {
    doneLabel: "Done",
    count: "3",
    size: "20.0 MiB",
    menuLabel: "3 selected",
    onDone: () => undefined,
    onMenu: () => undefined,
  };
  const buttons = [
    { id: "entry.copy", label: "Copy", icon: "copy" as const, enabled: true },
    { id: "menu:more", label: "More", icon: "more" as const, enabled: true, menu: true },
  ];

  it("reports how many buttons of More's width fit, less the room Done and the count take", () => {
    // The page draws no layout here: a 400 px bar and 44 px buttons (a button and its gap).
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(44);
    const slots: number[] = [];
    const { rerender } = render(
      <ActionBar
        label="Actions"
        buttons={buttons}
        onSelect={() => undefined}
        onSlotsChange={(n) => slots.push(n)}
      />,
    );
    expect(slots.at(-1)).toBe(9);
    rerender(
      <ActionBar
        label="Actions"
        buttons={buttons}
        onSelect={() => undefined}
        onSlotsChange={(n) => slots.push(n)}
        selection={selection}
      />,
    );
    expect(slots.at(-1)).toBe(7);
  });

  it("always keeps a slot for More, also on a bar narrower than one button", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(20);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(44);
    const slots: number[] = [];
    render(
      <ActionBar
        label="Actions"
        buttons={buttons}
        onSelect={() => undefined}
        onSlotsChange={(n) => slots.push(n)}
      />,
    );
    expect(slots.at(-1)).toBe(1);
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
          { id: "a", label: "src", locked: false },
          { id: "b", label: "Roots", locked: false, separatorBefore: true },
        ]}
        activeTabId="a"
        lockedLabel="locked"
        newTabLabel="New tab"
        panelActive
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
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
        tabs={[{ id: "a", label: "src", locked: false }]}
        activeTabId="a"
        lockedLabel="locked"
        newTabLabel="New tab"
        panelActive
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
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
