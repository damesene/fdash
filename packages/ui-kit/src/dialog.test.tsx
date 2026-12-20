// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { Sheet } from "./sheet.tsx";

afterEach(cleanup);

/** Opens a dialog from a button and closes it by unmounting, as the app does. */
function Harness({ kind }: { readonly kind: "dialog" | "alertdialog" | "sheet" }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const body = (
    <>
      <input aria-label="Name" />
      <Button data-autofocus onClick={close}>
        OK
      </Button>
    </>
  );
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      {open && kind === "sheet" ? (
        <Sheet title="Actions" onClose={close}>
          {body}
        </Sheet>
      ) : null}
      {open && kind !== "sheet" ? (
        <Dialog title="Rename" role={kind} onClose={close}>
          {body}
        </Dialog>
      ) : null}
    </>
  );
}

describe.each([
  ["dialog", "Rename"],
  ["alertdialog", "Rename"],
  ["sheet", "Actions"],
] as const)("%s", (kind, title) => {
  const role = kind === "sheet" ? "dialog" : kind;

  it("is modal, named by its title, starts on data-autofocus and closes on Escape with focus returned", async () => {
    render(<Harness kind={kind} />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole(role, { name: title });
    expect(dialog.getAttribute("aria-modal") ?? "true").toBe("true");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "OK" })).toBe(dialog.ownerDocument.activeElement),
    );
    fireEvent.keyDown(dialog.ownerDocument.activeElement ?? dialog, { key: "Escape" });
    expect(screen.queryByRole(role)).toBeNull();
    await waitFor(() => expect(opener).toBe(opener.ownerDocument.activeElement));
  });

  it("hides the rest of the page from assistive technology while open", () => {
    render(<Harness kind={kind} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    expect(screen.getByRole("button", { name: "OK" })).toBeDefined();
  });
});
