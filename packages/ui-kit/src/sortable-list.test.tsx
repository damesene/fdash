// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Choice, ChoiceList } from "./choice-list.tsx";
import { SortableList, type SortableListStrings } from "./sortable-list.tsx";

afterEach(cleanup);

const strings: SortableListStrings = {
  handle: (label) => `Move ${label}`,
  instructions: "Press Space to pick up.",
  pickedUp: (label, position, count) => `Picked up ${label}, ${position} of ${count}`,
  movedTo: (label, position, count) => `${label} at ${position} of ${count}`,
  dropped: (label, position, count) => `${label} dropped at ${position} of ${count}`,
  cancelled: (label) => `${label} cancelled`,
  move: {
    label: (label) => `Move ${label}`,
    up: "Move up",
    down: "Move down",
    top: "Move to top",
    bottom: "Move to bottom",
  },
};

describe("SortableList", () => {
  it("starts each row with a named, focusable handle described by the instructions", () => {
    render(
      <SortableList
        items={["Movies", "Music"].map((name) => ({ id: name, label: name, content: <span>{name}</span> }))}
        onMove={() => undefined}
        strings={strings}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => within(row).getAllByRole("button")[0]?.getAttribute("aria-label"))).toEqual([
      "Move Movies",
      "Move Music",
    ]);
    const handle = screen.getByRole("button", { name: "Move Movies" });
    expect(handle.tabIndex).toBe(0);
    const described = handle.getAttribute("aria-describedby");
    expect(described === null ? null : handle.ownerDocument.getElementById(described)?.textContent).toBe(
      "Press Space to pick up.",
    );
  });
});

describe("SortableList clicks after a drag", () => {
  const setup = () => {
    const removed = vi.fn<(name: string) => void>();
    render(
      <SortableList
        items={["Movies", "Music"].map((name) => ({
          id: name,
          label: name,
          content: (
            <button type="button" onClick={() => removed(name)}>
              Remove {name}
            </button>
          ),
        }))}
        onMove={() => undefined}
        strings={strings}
      />,
    );
    const at = { isPrimary: true, button: 0, clientX: 5, clientY: 5 };
    const handle = screen.getByRole("button", { name: "Move Movies" });
    fireEvent.pointerDown(handle, at);
    fireEvent.pointerMove(handle, { ...at, clientY: 30 });
    return { removed, handle, at };
  };

  it("takes a click right after the drop, before any timer has run", () => {
    const { removed, handle, at } = setup();
    fireEvent.pointerUp(handle, { ...at, clientY: 30 });
    const remove = screen.getByRole("button", { name: "Remove Music" });
    fireEvent.pointerDown(remove, at);
    fireEvent.pointerUp(remove, at);
    fireEvent.click(remove, { detail: 1 });
    expect(removed).toHaveBeenCalledExactlyOnceWith("Music");
  });

  it("takes a click right after Escape cancelled the drag", () => {
    const { removed, handle, at } = setup();
    fireEvent.keyDown(handle, { key: "Escape", code: "Escape" });
    const remove = screen.getByRole("button", { name: "Remove Music" });
    fireEvent.pointerDown(remove, at);
    fireEvent.click(remove, { detail: 1 });
    expect(removed).toHaveBeenCalledExactlyOnceWith("Music");
  });

  it("does not take the drop itself for a click on the handle, also after another finger's press", () => {
    const { handle, at } = setup();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move Music" }), { ...at, isPrimary: false });
    fireEvent.pointerUp(handle, { ...at, clientY: 30 });
    fireEvent.click(handle, { detail: 1 });
    expect(screen.queryByRole("menu")).toBeNull();
    // The next press is a click of its own.
    fireEvent.pointerDown(handle, at);
    fireEvent.pointerUp(handle, at);
    fireEvent.click(handle, { detail: 1 });
    expect(screen.getByRole("menu")).toBeDefined();
  });
});

describe("SortableList move menu (m6-accessibility item 10)", () => {
  const renderList = (onMove: (id: string, to: number) => void) =>
    render(
      <SortableList
        items={["Movies", "Music", "Photos"].map((name) => ({
          id: name,
          label: name,
          content: <span>{name}</span>,
        }))}
        onMove={onMove}
        strings={strings}
      />,
    );

  it("opens on a click of the handle, disables moves that change nothing and moves the item", async () => {
    const onMove = vi.fn<(id: string, to: number) => void>();
    renderList(onMove);
    fireEvent.click(screen.getByRole("button", { name: "Move Movies" }), { detail: 1 });
    const menu = await screen.findByRole("menu", { name: "Move Movies" });
    const item = (name: string) => within(menu).getByRole("menuitem", { name });
    expect(
      [item("Move up"), item("Move down"), item("Move to top"), item("Move to bottom")].map((e) =>
        e.hasAttribute("disabled"),
      ),
    ).toEqual([true, false, true, false]);
    fireEvent.click(item("Move to bottom"));
    expect(onMove).toHaveBeenCalledWith("Movies", 2);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move Music" }), { detail: 1 });
    fireEvent.click(
      within(await screen.findByRole("menu", { name: "Move Music" })).getByRole("menuitem", {
        name: "Move up",
      }),
    );
    expect(onMove).toHaveBeenLastCalledWith("Music", 0);
  });

  it("does not open on a keyboard click (Enter and Space pick the item up)", () => {
    renderList(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Move Photos" }), { detail: 0 });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("ChoiceList with sort", () => {
  it("keeps the choices' buttons after the handles", () => {
    const open = vi.fn<(name: string) => void>();
    const choices: readonly Choice[] = ["Movies", "Music"].map((name) => ({
      id: name,
      label: name,
      onSelect: () => {
        open(name);
      },
      actions: [{ id: "remove", label: `Remove ${name}`, icon: "×", onSelect: () => undefined }],
    }));
    render(<ChoiceList choices={choices} sort={{ onMove: () => undefined, strings }} />);
    const first = screen.getAllByRole("listitem")[0];
    expect(
      within(first as HTMLElement)
        .getAllByRole("button")
        .map((button): string | null => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Move Movies", "Movies", "Remove Movies"]);
    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    expect(open).toHaveBeenCalledWith("Music");
  });
});
