// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EntryRow } from "./entry-row.tsx";

afterEach(cleanup);

/** What a screen reader says after the name of an element. */
function describedBy(element: HTMLElement): string {
  const ids = element.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => element.ownerDocument.getElementById(id)?.textContent).join(", ");
}

describe("EntryRow", () => {
  it("says its version, its tag and its state with its name", () => {
    render(
      <ul>
        <EntryRow
          label="Checksum"
          detail="1.3.0"
          tag="Built in"
          description="Computes checksums"
          state={{ text: "Updates after restart", tone: "waiting" }}
        />
      </ul>,
    );
    expect(describedBy(screen.getByRole("region", { name: "Checksum" }))).toBe(
      "1.3.0, Built in, Updates after restart · Computes checksums",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens with one button that is named by what it leads to, beside its controls", () => {
    const onOpen = vi.fn();
    render(
      <ul>
        <EntryRow label="Checksum" tag="Built in" open={{ label: "Checksum", onOpen }}>
          <span>control</span>
        </EntryRow>
        <EntryRow label="Clock" open={{ label: "Clock, versions", onOpen, expanded: true }} />
      </ul>,
    );
    const button = within(screen.getByRole("region", { name: "Checksum" })).getByRole("button");
    expect(button.getAttribute("aria-label")).toBe("Checksum");
    expect(button.hasAttribute("aria-expanded")).toBe(false);
    expect(describedBy(button)).toBe("Built in");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Clock, versions", expanded: true })).toBeTruthy();
  });
});
