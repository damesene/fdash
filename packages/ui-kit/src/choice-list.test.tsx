// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Choice, ChoiceList } from "./choice-list.tsx";

afterEach(cleanup);

function choices(onAction: (what: string) => void, names = ["Movies", "Music"]): readonly Choice[] {
  return names.map((name, index) => ({
    key: name,
    label: name,
    onSelect: () => onAction(`open ${name}`),
    actions: [
      {
        key: "up",
        label: `Move ${name} up`,
        icon: "↑",
        disabled: index === 0,
        onSelect: () => onAction(`up ${name}`),
      },
      { key: "remove", label: `Remove ${name}`, icon: "×", onSelect: () => onAction(`remove ${name}`) },
    ],
  }));
}

describe("ChoiceList", () => {
  it("draws each choice's actions as named buttons after it, disabled ones doing nothing", () => {
    const onAction = vi.fn();
    render(<ChoiceList choices={choices(onAction)} />);
    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Music up" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Movies" }));
    expect(screen.getByRole("button", { name: "Move Movies up" })).toHaveProperty("disabled", true);
    expect(onAction.mock.calls).toEqual([["open Music"], ["up Music"], ["remove Movies"]]);
  });

  it("puts focus back on the moved choice's button when the change lost it", () => {
    const onAction = vi.fn();
    const { rerender } = render(<ChoiceList choices={choices(onAction)} />);
    const up = screen.getByRole("button", { name: "Move Music up" });
    up.focus();
    fireEvent.click(up);
    up.blur();
    // The list comes back with Music first: its Move up is now disabled, so Remove takes focus.
    rerender(<ChoiceList choices={choices(onAction, ["Music", "Movies"])} />);
    const remove = screen.getByRole("button", { name: "Remove Music" });
    expect(remove.ownerDocument.activeElement).toBe(remove);
  });
});
