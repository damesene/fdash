// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button.tsx";
import { Menu, type MenuAnchor } from "./menu.tsx";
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
          title="More actions"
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
  ["fine without an anchor (dialog)", "fine", false, "dialog"],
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
