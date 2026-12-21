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

/** A dialog whose action moves focus elsewhere (as "Edit path" focuses the path field). */
function FocusTaker() {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      {editing ? <input aria-label="Path" ref={(element) => element?.focus()} /> : null}
      {open ? (
        <Dialog title="Path" onClose={() => setOpen(false)}>
          <Button
            onClick={() => {
              setOpen(false);
              setEditing(true);
            }}
          >
            Edit path
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}

describe("focus return", () => {
  it("leaves focus where an action moved it when the dialog closes", async () => {
    render(<FocusTaker />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Edit path" }));
    const field = screen.getByRole("textbox", { name: "Path" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(field.ownerDocument.activeElement).toBe(field);
  });
});

describe.each([
  ["Dialog", Dialog],
  ["Sheet", Sheet],
] as const)("%s actions", (_name, Container) => {
  const fields = Array.from({ length: 30 }, (_, index) => `Field ${index + 1}`);

  it("draws the title, then the body, then the actions bar, with the buttons outside the body", () => {
    render(
      <Container
        title="Settings"
        onClose={() => undefined}
        actions={
          <>
            <Button>Cancel</Button>
            <Button type="submit">Save</Button>
          </>
        }
      >
        {fields.map((label) => (
          <input key={label} aria-label={label} />
        ))}
      </Container>,
    );
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const heading = within(dialog).getByRole("heading", { name: "Settings" });
    const bar = within(dialog).getByRole("group");
    const save = within(bar).getByRole("button", { name: "Save" });
    expect(within(bar).getByRole("button", { name: "Cancel" })).toBeDefined();
    // No field sits in the actions bar, and the bar comes after the last field and the title.
    expect(within(bar).queryByRole("textbox")).toBeNull();
    const last = within(dialog).getByRole("textbox", { name: "Field 30" });
    expect(last.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.contains(heading)).toBe(false);
  });

  it("makes body and actions one form when it has onSubmit: Enter in a field submits", () => {
    const submitted: string[] = [];
    render(
      <Container
        title="Name"
        onClose={() => undefined}
        busy
        onSubmit={() => submitted.push("submitted")}
        actions={<Button type="submit">OK</Button>}
      >
        <input aria-label="Name" />
      </Container>,
    );
    const dialog = screen.getByRole("dialog", { name: "Name" });
    fireEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    fireEvent.submit(within(dialog).getByRole("textbox", { name: "Name" }));
    expect(submitted).toEqual(["submitted", "submitted"]);
    const form = within(dialog).getByRole("form", { name: "Name" });
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(form.contains(within(dialog).getByRole("button", { name: "OK" }))).toBe(true);
  });

  it("has no actions bar without actions", () => {
    render(
      <Container title="Bookmarks" onClose={() => undefined}>
        <p>None yet</p>
      </Container>,
    );
    expect(within(screen.getByRole("dialog", { name: "Bookmarks" })).queryByRole("group")).toBeNull();
  });
});
