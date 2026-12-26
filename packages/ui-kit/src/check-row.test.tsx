// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CheckRow } from "./check-row.tsx";
import { FilterChips } from "./filter-chips.tsx";

afterEach(cleanup);

it("CheckRow names its checkbox in full, describes it in short and opens its details in place", () => {
  const [onCheckedChange, onToggle] = [vi.fn(), vi.fn()];
  const row = (open: boolean) => (
    <CheckRow
      label="Change /media/a.mp3"
      text="a.mp3"
      checked
      onCheckedChange={onCheckedChange}
      summary="Year: 1991"
      marks={<span>Hard links</span>}
      details={{ label: "Details of a.mp3", open, onToggle, content: "All of it" }}
    />
  );
  const { rerender, container } = render(row(false));
  const box = screen.getByRole("checkbox", { name: "Change /media/a.mp3" });
  const { ownerDocument } = box;
  const facts = (box.getAttribute("aria-describedby") ?? "").split(" ");
  expect(facts.map((id) => ownerDocument.getElementById(id)?.textContent)).toEqual([
    "Year: 1991",
    "Hard links",
  ]);
  expect(container.textContent).toBe("a.mp3Year: 1991Hard links");
  fireEvent.click(box);
  expect(onCheckedChange.mock.calls).toEqual([[false]]);
  const arrow = screen.getByRole("button", { name: "Details of a.mp3" });
  expect(arrow.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(arrow);
  expect(onToggle).toHaveBeenCalledOnce();
  rerender(row(true));
  expect(arrow.getAttribute("aria-expanded")).toBe("true");
  expect(container.textContent).toBe("a.mp3Year: 1991Hard linksAll of it");
});

it("FilterChips says which one is in force and reports the chosen one", () => {
  const onSelect = vi.fn();
  const chips = [
    { id: "all", text: "All: 3" },
    { id: "links", text: "Hard links: 1", tone: "attention" as const },
  ];
  render(<FilterChips label="Show" chips={chips} value="links" onSelect={onSelect} />);
  const pressed = screen.getAllByRole("button").map((chip) => chip.getAttribute("aria-pressed"));
  expect([screen.getByRole("group", { name: "Show" }) !== null, ...pressed]).toEqual([true, "false", "true"]);
  fireEvent.click(screen.getByRole("button", { name: "All: 3" }));
  expect(onSelect).toHaveBeenCalledWith("all");
});
