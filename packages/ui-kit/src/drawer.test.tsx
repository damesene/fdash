// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackEntryProvider } from "./back-entry.tsx";
import { Button } from "./button.tsx";
import { Drawer } from "./drawer.tsx";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Harness({
  drag = null,
  addBackEntry,
}: {
  readonly drag?: number | null;
  readonly addBackEntry?: (onBack: () => void) => () => void;
}) {
  const [open, setOpen] = useState(false);
  const drawer = (
    <Drawer
      label="Bookmarks"
      open={open}
      drag={drag}
      onClose={() => setOpen(false)}
      content={<Button onClick={() => setOpen(false)}>work</Button>}
    >
      <main>
        <Button onClick={() => setOpen(true)}>Open</Button>
      </main>
    </Drawer>
  );
  return addBackEntry === undefined ? (
    drawer
  ) : (
    <BackEntryProvider addBackEntry={addBackEntry}>{drawer}</BackEntryProvider>
  );
}

/** Lets the slide in or out finish. */
function settle() {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

describe("Drawer", () => {
  it("is absent while closed, then a named dialog that takes focus and makes what it covers inert", () => {
    render(<Harness />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    settle();
    const dialog = screen.getByRole("dialog", { name: "Bookmarks" });
    expect(dialog.contains(dialog.ownerDocument.activeElement)).toBe(true);
    // What it covers is out of reach (inert, and hidden from assistive technology).
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.getByRole("main", { hidden: true })).toBeTruthy();
  });

  it("closes on Escape, slides out and gives focus back", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    settle();
    fireEvent.keyDown(opener.ownerDocument.activeElement ?? opener, { key: "Escape" });
    expect(screen.getByRole("main")).toBeTruthy();
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    settle(); // Radix gives focus back a task after the dialog went.
    expect(opener.ownerDocument.activeElement).toBe(opener);
  });

  it("closes on Back while open, and its entry goes when it closes another way", () => {
    const live: (() => void)[] = [];
    const add = (onBack: () => void) => {
      live.push(onBack);
      return () => {
        live.splice(live.indexOf(onBack), 1);
      };
    };
    render(<Harness addBackEntry={add} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    settle();
    expect(live).toHaveLength(1);
    act(() => live.at(-1)?.());
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(live).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    settle();
    fireEvent.click(screen.getByRole("button", { name: "work" }));
    settle();
    expect(live).toHaveLength(0);
  });

  it("shows while a finger pulls it closed, without making what it covers inert", () => {
    render(<Harness drag={40} />);
    expect(screen.getByRole("dialog", { name: "Bookmarks" })).toBeTruthy();
    expect(screen.getByRole("main")).toBeTruthy();
  });
});
