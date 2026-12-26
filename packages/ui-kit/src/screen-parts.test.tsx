// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardList } from "./card-list.tsx";
import { DetailsPane } from "./details-pane.tsx";
import { Notice } from "./notice.tsx";
import { OverflowBar, type OverflowBarItem } from "./overflow-bar.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const isMarked = (element: HTMLElement) => element.getAttribute("aria-pressed") === "true";

describe("CardList", () => {
  const items = Array.from({ length: 10 }, (_, at) => ({
    id: String(at),
    title: `Card ${at}`,
    selected: at === 1,
  }));

  it("chooses a card, and says which one is chosen and by which digit", () => {
    const onSelect = vi.fn();
    render(<CardList label="Found" items={items} numbered onSelect={onSelect} />);
    const cards = screen.getAllByRole("button");
    expect(cards.map(isMarked).indexOf(true)).toBe(1);
    expect(cards.at(8)?.getAttribute("aria-keyshortcuts")).toBe("9");
    expect(cards.at(9)?.hasAttribute("aria-keyshortcuts")).toBe(false);
    fireEvent.click(cards[2] as HTMLElement);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("2");
  });

  it("chooses nothing while it is disabled", () => {
    const onSelect = vi.fn();
    render(<CardList label="Found" items={items} disabled onSelect={onSelect} />);
    fireEvent.click(screen.getAllByRole("button")[0] as HTMLElement);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("DetailsPane", () => {
  const both = (isCovering: boolean | undefined, onBack = vi.fn()) => (
    <>
      <button type="button">In the list</button>
      {isCovering === undefined ? null : (
        <DetailsPane title="Alien" covers={isCovering ? { backLabel: "Back", onBack } : undefined}>
          <input aria-label="Year" />
        </DetailsPane>
      )}
    </>
  );

  it("takes the focus when it covers the list and gives it back", () => {
    const { rerender } = render(both(undefined));
    const before = screen.getByRole("button", { name: "In the list" });
    before.focus();
    rerender(both(true));
    expect(screen.getByRole("region", { name: "Alien" }).matches(":focus")).toBe(true);
    rerender(both(undefined));
    expect(before.matches(":focus")).toBe(true);
  });

  it("goes back with the button and with Escape", () => {
    const onBack = vi.fn();
    render(both(true, onBack));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Year" }), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("leaves the focus alone beside the list, and has no way back", () => {
    const { rerender } = render(both(undefined));
    screen.getByRole("button", { name: "In the list" }).focus();
    rerender(both(false));
    expect(screen.getByRole("button", { name: "In the list" }).matches(":focus")).toBe(true);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });
});

describe("Notice", () => {
  it("is read out at once only when something failed", () => {
    render(<Notice tone="warning" text="Two files have no year" />);
    expect(screen.getByRole("status").textContent).toContain("Two files have no year");
    cleanup();
    render(<Notice tone="error" text="It did not work" />);
    expect(screen.getByRole("alert").textContent).toContain("It did not work");
  });
});

describe("OverflowBar", () => {
  const item = (id: string, more: Partial<OverflowBarItem> = {}): OverflowBarItem => ({
    id,
    content: <button type="button">{id}</button>,
    menu: { label: id },
    ...more,
  });
  const bar = (items: readonly OverflowBarItem[], shown: readonly number[], onMenuSelect = vi.fn()) =>
    render(
      <UiRoot theme="dark" input="fine">
        <OverflowBar
          label="Tools"
          items={items}
          menuLabel="More"
          onMenuSelect={onMenuSelect}
          fits={() => new Set(shown)}
        />
      </UiRoot>,
    );

  it("has no menu while everything fits", () => {
    bar([item("Scan"), item("Clear")], [0, 1]);
    expect(screen.getAllByRole("button").map(({ textContent }) => textContent)).toEqual(["Scan", "Clear"]);
  });

  it("puts what does not fit, and what is rare, into the menu", () => {
    const onMenuSelect = vi.fn();
    bar([item("Scan"), item("Clear"), item("About", { rare: true })], [0, 2], onMenuSelect);
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual(["Clear", "About"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear" }));
    expect(onMenuSelect).toHaveBeenCalledExactlyOnceWith("Clear");
  });
});
