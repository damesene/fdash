// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Menu } from "./menu.tsx";
import type { MenuItem } from "./menu-item.ts";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const ITEMS: readonly MenuItem[] = [
  { id: "s1", label: "Films", action: { id: "add", label: "Add Films to tabs", icon: "newTab" } },
  {
    id: "s2",
    label: "Work",
    action: { id: "add", label: "Add Work to tabs", icon: "newTab", disabled: true },
  },
  { id: "s3", label: "Plain" },
];

function Harness({ input, log }: { readonly input: InputDensity; readonly log: string[] }) {
  const [open, setOpen] = useState(true);
  return (
    <UiRoot input={input} theme="system">
      <button type="button">Opener</button>
      {open ? (
        <Menu
          label="Tab sets"
          items={ITEMS}
          anchor={{ getBoundingClientRect: () => new DOMRect(0, 0, 10, 10) }}
          onClose={() => {
            log.push("close");
            setOpen(false);
          }}
          onSelect={(id) => log.push(`select ${id}`)}
          onAction={(actionId, itemId) => log.push(`${actionId} ${itemId}`)}
        />
      ) : null}
    </UiRoot>
  );
}

describe.each(["fine", "coarse"] as const)("a menu item's trailing action (%s input)", (input) => {
  it("is a menu item of its own, named by its label, after the item it acts on", () => {
    render(<Harness input={input} log={[]} />);
    const menu = screen.getByRole("menu", { name: "Tab sets" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Films", "Add Films to tabs", "Work", "Add Work to tabs", "Plain"]);
    const add = within(menu).getByRole("menuitem", { name: "Add Films to tabs" });
    expect(add.getAttribute("title")).toBe("Add Films to tabs");
    expect(within(menu).getByRole("menuitem", { name: "Add Work to tabs" })).toHaveProperty("disabled", true);
  });

  it("closes the menu and reports the action's id with the item's", () => {
    const log: string[] = [];
    render(<Harness input={input} log={log} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Add Films to tabs" }));
    expect(log).toEqual(["close", "add s1"]);
  });

  it("leaves a press on the item itself to onSelect", () => {
    const log: string[] = [];
    render(<Harness input={input} log={log} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Films" }));
    expect(log).toEqual(["close", "select s1"]);
  });
});
