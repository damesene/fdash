// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { Menu, type MenuAnchor, pointAnchor } from "./menu.tsx";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const ITEMS = [
  { id: "copy", label: "Copy" },
  { id: "rename", label: "Rename", disabled: true },
  { id: "delete", label: "Delete" },
];

const anchor: MenuAnchor = { getBoundingClientRect: () => new DOMRect(10, 10, 80, 24) };

function Harness({
  input,
  withAnchor,
  log,
}: {
  readonly input: InputDensity;
  readonly withAnchor: boolean;
  readonly log: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <UiRoot input={input} theme="system">
      <Button onClick={() => setOpen(true)}>More</Button>
      {open ? (
        <Menu
          label="More actions"
          items={ITEMS}
          {...(withAnchor ? { anchor } : {})}
          onClose={() => {
            log.push("close");
            setOpen(false);
          }}
          onSelect={(id) => log.push(id)}
        />
      ) : null}
    </UiRoot>
  );
}

function open(): HTMLElement {
  const opener = screen.getByRole("button", { name: "More" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

function focused(): Element | null {
  return screen.getByRole("menu", { name: "More actions" }).ownerDocument.activeElement;
}

describe.each([
  ["coarse (sheet)", "coarse", false, "dialog"],
  ["fine with an anchor (dropdown)", "fine", true, "dialog"],
  ["fine without an anchor (popup at the focused element)", "fine", false, "dialog"],
] as const)("Menu on %s", (_name, input, withAnchor, container) => {
  it("lists the items as menu items, disabled ones included", () => {
    render(<Harness input={input} withAnchor={withAnchor} log={[]} />);
    open();
    expect(screen.getByRole(container, { name: "More actions" })).toBeDefined();
    const menu = screen.getByRole("menu", { name: "More actions" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Copy", "Rename", "Delete"]);
    expect(within(menu).getByRole("menuitem", { name: "Rename" })).toHaveProperty("disabled", true);
  });

  it("moves with the arrow keys, skipping disabled items and wrapping", async () => {
    render(<Harness input={input} withAnchor={withAnchor} log={[]} />);
    open();
    const menu = screen.getByRole("menu", { name: "More actions" });
    const copy = within(menu).getByRole("menuitem", { name: "Copy" });
    const del = within(menu).getByRole("menuitem", { name: "Delete" });
    await waitFor(() => expect(focused()).toBe(copy));
    // Radix moves focus in a timeout after the key.
    fireEvent.keyDown(copy, { key: "ArrowDown" });
    await waitFor(() => expect(focused()).toBe(del));
    fireEvent.keyDown(del, { key: "ArrowDown" });
    await waitFor(() => expect(focused()).toBe(copy));
    fireEvent.keyDown(copy, { key: "ArrowUp" });
    await waitFor(() => expect(focused()).toBe(del));
  });

  it("closes before running the chosen item, and returns focus", async () => {
    const log: string[] = [];
    render(<Harness input={input} withAnchor={withAnchor} log={log} />);
    const opener = open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(log).toEqual(["close", "delete"]);
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(opener.ownerDocument.activeElement).toBe(opener));
  });

  it("ignores disabled items and closes on Escape", () => {
    const log: string[] = [];
    render(<Harness input={input} withAnchor={withAnchor} log={log} />);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(log).toEqual([]);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Copy" }), { key: "Escape" });
    expect(log).toEqual(["close"]);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Menu on fine input", () => {
  it("opens as a popup at the point it is given (the pointer)", async () => {
    const asked: string[] = [];
    const point = pointAnchor(40, 70);
    const at: MenuAnchor = {
      getBoundingClientRect: () => {
        asked.push("point");
        return point.getBoundingClientRect();
      },
    };
    render(
      <UiRoot input="fine" theme="system">
        <Menu
          label="File actions"
          items={ITEMS}
          anchor={at}
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    expect(screen.getByRole("menu", { name: "File actions" })).toBeDefined();
    await waitFor(() => expect(asked).toContain("point"));
    expect(point.getBoundingClientRect()).toMatchObject({ x: 40, y: 70, width: 0, height: 0 });
  });

  it("opens at the focused element without an anchor, never as a centred dialog", async () => {
    render(<Harness input="fine" withAnchor={false} log={[]} />);
    const opener = screen.getByRole("button", { name: "More" });
    const measured = vi.spyOn(opener, "getBoundingClientRect");
    open();
    await waitFor(() => expect(measured).toHaveBeenCalled());
  });

  it("shows each item's shortcut as a hint, named by the label alone", () => {
    render(
      <UiRoot input="fine" theme="system">
        <Menu
          label="File actions"
          items={[{ id: "delete", label: "Delete", shortcut: "F8" }]}
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    const item = screen.getByRole("menuitem", { name: "Delete" });
    expect(item.getAttribute("aria-keyshortcuts")).toBe("F8");
    expect(item.textContent).toBe("DeleteF8");
  });

  it("draws a separator before an item that starts a group", () => {
    render(
      <UiRoot input="fine" theme="system">
        <Menu
          label="Bookmarks"
          items={[
            { id: "a", label: "/media/Movies" },
            { id: "add", label: "Add current folder", separatorBefore: true },
          ]}
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    const menu = screen.getByRole("menu", { name: "Bookmarks" });
    const separator = within(menu).getByRole("separator");
    const [bookmark, add] = within(menu).getAllByRole("menuitem");
    const following = (a: Node, b: Node | undefined) =>
      b !== undefined && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(following(separator, bookmark)).toBe(false);
    expect(following(separator, add)).toBe(true);
  });

  it("keeps the browser's context menu away from the menu", () => {
    render(<Harness input="fine" withAnchor log={[]} />);
    open();
    const menu = screen.getByRole("dialog", { name: "More actions" });
    expect(fireEvent.contextMenu(menu)).toBe(false);
  });

  it.each(["fine", "coarse"] as const)(
    "draws an item's icon before its label on %s input, named by the label",
    (input) => {
      render(
        <UiRoot input={input} theme="system">
          <Menu
            label="File"
            items={[
              { id: "copy", label: "Copy", icon: "copy" },
              { id: "plain", label: "Plain" },
            ]}
            anchor={anchor}
            onSelect={() => undefined}
            onClose={() => undefined}
          />
        </UiRoot>,
      );
      const copy = screen.getByRole("menuitem", { name: "Copy" });
      const icon = within(copy).getByTestId("menu-item-icon");
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(
        within(screen.getByRole("menuitem", { name: "Plain" })).queryByTestId("menu-item-icon"),
      ).toBeNull();
    },
  );
});

describe("Menu at a point on coarse input (popupOnTouch)", () => {
  const CHOICES = [
    { id: "copy", label: "Copy here" },
    { id: "move", label: "Move here", preferred: true },
  ];

  it("opens as a popup at the point, not as a bottom sheet", async () => {
    const asked: string[] = [];
    const point = pointAnchor(120, 300);
    const at: MenuAnchor = {
      getBoundingClientRect: () => {
        asked.push("point");
        return point.getBoundingClientRect();
      },
    };
    render(
      <UiRoot input="coarse" theme="system">
        <Menu
          label="Drop"
          items={CHOICES}
          anchor={at}
          popupOnTouch
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    expect(screen.getByRole("menu", { name: "Drop" })).toBeDefined();
    // A sheet carries the title as a heading; the popup is named by it only.
    expect(screen.queryByRole("heading", { name: "Drop" })).toBeNull();
    await waitFor(() => expect(asked).toContain("point"));
  });

  it("stays a bottom sheet without an anchor", () => {
    render(
      <UiRoot input="coarse" theme="system">
        <Menu
          label="Drop"
          items={CHOICES}
          popupOnTouch
          onClose={() => undefined}
          onSelect={() => undefined}
        />
      </UiRoot>,
    );
    expect(screen.getByRole("heading", { name: "Drop" })).toBeDefined();
  });

  it("starts focus on the preferred item and closes on Escape", async () => {
    const log: string[] = [];
    render(
      <UiRoot input="coarse" theme="system">
        <Menu
          label="Drop"
          items={CHOICES}
          anchor={anchor}
          popupOnTouch
          onClose={() => log.push("close")}
          onSelect={(id) => log.push(id)}
        />
      </UiRoot>,
    );
    const move = screen.getByRole("menuitem", { name: "Move here" });
    await waitFor(() => expect(move.ownerDocument.activeElement).toBe(move));
    fireEvent.keyDown(move, { key: "Escape" });
    expect(log).toEqual(["close"]);
  });
});

/** A menu whose item opens a dialog (the app menu's Settings). */
function MenuThenDialog({ input }: { readonly input: InputDensity }) {
  const [shown, setShown] = useState<"none" | "menu" | "dialog">("none");
  return (
    <UiRoot input={input} theme="system">
      <Button onClick={() => setShown("menu")}>App</Button>
      {shown === "menu" ? (
        <Menu
          label="App menu"
          items={[{ id: "settings", label: "Settings" }]}
          onClose={() => setShown("none")}
          onSelect={() => setShown("dialog")}
        />
      ) : null}
      {shown === "dialog" ? (
        <Dialog title="Settings" onClose={() => setShown("none")}>
          <Button>Inside</Button>
        </Dialog>
      ) : null}
    </UiRoot>
  );
}

describe.each<InputDensity>(["fine", "coarse"])("a dialog opened from a menu item (%s)", (input) => {
  it("returns focus to the menu's button when it closes", async () => {
    render(<MenuThenDialog input={input} />);
    const opener = screen.getByRole("button", { name: "App" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(dialog.contains(dialog.ownerDocument.activeElement)).toBe(true));
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Inside" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
    await waitFor(() => expect(opener.ownerDocument.activeElement).toBe(opener));
  });
});
