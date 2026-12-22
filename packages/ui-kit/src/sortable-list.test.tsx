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
