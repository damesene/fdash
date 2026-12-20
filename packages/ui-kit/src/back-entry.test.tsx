// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BackEntryProvider } from "./back-entry.tsx";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { Menu } from "./menu.tsx";
import { Sheet } from "./sheet.tsx";

afterEach(cleanup);

/** Back entries as the app's history keeps them: the newest is used first. */
function backEntries() {
  const live: { onBack: () => void }[] = [];
  return {
    live,
    add: (onBack: () => void) => {
      const entry = { onBack };
      live.push(entry);
      return () => {
        const index = live.indexOf(entry);
        if (index >= 0) live.splice(index, 1);
      };
    },
    back: () => live.pop()?.onBack(),
  };
}

function Harness({ kind }: { readonly kind: "dialog" | "sheet" | "menu" }) {
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  if (!open) return <Button onClick={() => setOpen(true)}>Open</Button>;
  if (kind === "menu") {
    const anchor = { getBoundingClientRect: () => new DOMRect(0, 0, 10, 10) };
    return (
      <Menu
        title="Actions"
        items={[{ id: "a", label: "A" }]}
        onSelect={() => undefined}
        onClose={close}
        anchor={anchor}
      />
    );
  }
  const Container = kind === "sheet" ? Sheet : Dialog;
  return (
    <Container title="Actions" onClose={close}>
      <Button onClick={close}>OK</Button>
    </Container>
  );
}

describe.each(["dialog", "sheet", "menu"] as const)("Back with a %s open", (kind) => {
  it("closes it first, and its entry goes when it closes another way", () => {
    const entries = backEntries();
    render(
      <BackEntryProvider addBackEntry={entries.add}>
        <Harness kind={kind} />
      </BackEntryProvider>,
    );
    expect(entries.live).toHaveLength(1);
    act(() => entries.back());
    expect(screen.queryByRole(kind === "menu" ? "menu" : "dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(entries.live).toHaveLength(1);
    const inside = screen.getAllByRole(kind === "menu" ? "menuitem" : "button")[0];
    if (inside === undefined) throw new Error("nothing to focus inside");
    fireEvent.keyDown(inside, { key: "Escape" });
    expect(entries.live).toHaveLength(0);
  });
});

it("ignores Back without a provider", () => {
  render(<Harness kind="dialog" />);
  expect(screen.getByRole("dialog")).toBeDefined();
});
