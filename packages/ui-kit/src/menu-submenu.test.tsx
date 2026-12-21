// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BackEntryProvider } from "./back-entry.tsx";
import { Menu, type MenuItem, pointAnchor } from "./menu.tsx";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const ITEMS: readonly MenuItem[] = [
  { id: "copy", label: "Copy" },
  {
    id: "category:archive",
    label: "Archive",
    icon: "archive",
    separatorBefore: true,
    children: [
      { id: "pack", label: "Pack into zip", icon: { name: "command", plugin: true } },
      { id: "unpack-here", label: "Unpack here", shortcut: "Alt+F9" },
    ],
  },
  { id: "sha", label: "SHA-256 checksums" },
];

/** The environment's Back entries, last added used first (a phone's system back). */
function backStack() {
  const entries: (() => void)[] = [];
  return {
    add: (onBack: () => void) => {
      entries.push(onBack);
      return () => {
        const at = entries.indexOf(onBack);
        if (at >= 0) entries.splice(at, 1);
      };
    },
    back: () => act(() => entries.pop()?.()),
  };
}

function Harness({
  input,
  log,
  back,
}: {
  readonly input: InputDensity;
  readonly log: string[];
  readonly back?: ReturnType<typeof backStack>;
}) {
  const [open, setOpen] = useState(true);
  const menu = open ? (
    <Menu
      label="File actions"
      items={ITEMS}
      anchor={pointAnchor(20, 20)}
      backLabel={(name) => `Back from ${name}`}
      onClose={() => {
        log.push("close");
        setOpen(false);
      }}
      onSelect={(id) => log.push(id)}
    />
  ) : null;
  return (
    <UiRoot input={input} theme="system">
      {back === undefined ? menu : <BackEntryProvider addBackEntry={back.add}>{menu}</BackEntryProvider>}
    </UiRoot>
  );
}

/** The focused element (the menu's popup or sheet is a dialog while it is open). */
const focused = () => screen.getAllByRole("dialog")[0]?.ownerDocument.activeElement ?? null;
const archiveItem = () =>
  within(screen.getByRole("menu", { name: "File actions" })).getByRole("menuitem", { name: "Archive" });

describe("a submenu on fine input (a flyout)", () => {
  it("announces the submenu item, opens it with Right Arrow into its first item, and closes it with Left Arrow", async () => {
    render(<Harness input="fine" log={[]} />);
    const archive = archiveItem();
    expect(archive.getAttribute("aria-haspopup")).toBe("menu");
    expect(archive.getAttribute("aria-expanded")).toBe("false");
    archive.focus();
    fireEvent.keyDown(archive, { key: "ArrowRight" });
    const flyout = await screen.findByRole("menu", { name: "Archive" });
    expect(
      within(flyout)
        .getAllByRole("menuitem")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Pack into zip", "Unpack here"]);
    expect(archive.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() =>
      expect(focused()).toBe(within(flyout).getByRole("menuitem", { name: "Pack into zip" })),
    );
    // Arrow keys move inside the flyout.
    fireEvent.keyDown(within(flyout).getByRole("menuitem", { name: "Pack into zip" }), { key: "ArrowDown" });
    await waitFor(() =>
      expect(focused()).toBe(within(flyout).getByRole("menuitem", { name: "Unpack here" })),
    );
    fireEvent.keyDown(within(flyout).getByRole("menuitem", { name: "Unpack here" }), { key: "ArrowLeft" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Archive" })).toBeNull());
    expect(focused()).toBe(archive);
    // The parent menu is still open.
    expect(screen.getByRole("menu", { name: "File actions" })).toBeDefined();
  });

  it("opens with Enter, runs a child item and closes the whole menu first", async () => {
    const log: string[] = [];
    render(<Harness input="fine" log={log} />);
    const archive = archiveItem();
    archive.focus();
    fireEvent.click(archive, { detail: 0 });
    const flyout = await screen.findByRole("menu", { name: "Archive" });
    await waitFor(() =>
      expect(focused()).toBe(within(flyout).getByRole("menuitem", { name: "Pack into zip" })),
    );
    const here = within(flyout).getByRole("menuitem", { name: "Unpack here" });
    expect(here.getAttribute("aria-keyshortcuts")).toBe("Alt+F9");
    fireEvent.click(here);
    expect(log).toEqual(["close", "unpack-here"]);
  });

  it("opens on hover without taking focus, and closes when another item is hovered", async () => {
    render(<Harness input="fine" log={[]} />);
    fireEvent.pointerEnter(archiveItem(), { pointerType: "mouse" });
    const flyout = await screen.findByRole("menu", { name: "Archive" });
    expect(flyout.contains(focused())).toBe(false);
    fireEvent.pointerEnter(screen.getByRole("menuitem", { name: "Copy" }), { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Archive" })).toBeNull());
  });

  it("closes only the flyout on Escape", async () => {
    const log: string[] = [];
    render(<Harness input="fine" log={log} />);
    const archive = archiveItem();
    archive.focus();
    fireEvent.keyDown(archive, { key: "ArrowRight" });
    const flyout = await screen.findByRole("menu", { name: "Archive" });
    await waitFor(() => expect(flyout.contains(focused())).toBe(true));
    fireEvent.keyDown(focused() ?? flyout, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Archive" })).toBeNull());
    expect(log).toEqual([]);
    expect(focused()).toBe(archive);
  });
});

describe("a submenu on coarse input (the sheet drills in)", () => {
  it("drills into the submenu under a back row, and the back row returns", async () => {
    render(<Harness input="coarse" log={[]} />);
    const sheet = screen.getByRole("dialog", { name: "File actions" });
    fireEvent.click(archiveItem());
    const submenu = within(sheet).getByRole("menu", { name: "Archive" });
    expect(
      within(submenu)
        .getAllByRole("menuitem")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Pack into zip", "Unpack here"]);
    expect(screen.queryByRole("menuitem", { name: "Copy" })).toBeNull();
    await waitFor(() =>
      expect(focused()).toBe(within(submenu).getByRole("menuitem", { name: "Pack into zip" })),
    );
    const backRow = within(sheet).getByRole("button", { name: "Back from Archive" });
    expect(backRow.textContent).toBe("Archive");
    fireEvent.click(backRow);
    expect(within(sheet).getByRole("menu", { name: "File actions" })).toBeDefined();
    expect(within(sheet).queryByRole("button", { name: "Back from Archive" })).toBeNull();
    await waitFor(() => expect(focused()).toBe(archiveItem()));
  });

  it("returns to the parent level on Back before Back closes the sheet, and runs a drilled item", () => {
    const log: string[] = [];
    const back = backStack();
    render(<Harness input="coarse" log={log} back={back} />);
    fireEvent.click(archiveItem());
    expect(screen.getByRole("menu", { name: "Archive" })).toBeDefined();
    back.back();
    expect(screen.queryByRole("menu", { name: "Archive" })).toBeNull();
    expect(log).toEqual([]);
    fireEvent.click(archiveItem());
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpack here" }));
    expect(log).toEqual(["close", "unpack-here"]);
  });

  it("closes on Back at the top level", () => {
    const log: string[] = [];
    const back = backStack();
    render(<Harness input="coarse" log={log} back={back} />);
    back.back();
    expect(log).toEqual(["close"]);
  });
});
