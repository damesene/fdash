// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { Sheet } from "./sheet.tsx";

afterEach(cleanup);

const enter = (element: Element) => fireEvent.keyDown(element, { key: "Enter" });

describe.each([
  ["Dialog", Dialog],
  ["Sheet", Sheet],
] as const)("Enter in a %s", (_name, View) => {
  function Confirm(props: {
    readonly onSubmit?: () => void;
    readonly onPrimary?: () => void;
    readonly onCancel?: () => void;
    readonly onClose?: () => void;
    readonly disabled?: boolean;
    readonly field?: ReactNode;
  }) {
    return (
      <View
        title="Delete"
        onClose={props.onClose ?? (() => undefined)}
        {...(props.onSubmit === undefined ? {} : { onSubmit: props.onSubmit })}
        actions={
          <>
            <Button onClick={props.onCancel}>Cancel</Button>
            <Button
              type={props.onSubmit === undefined ? "button" : "submit"}
              variant="danger"
              disabled={props.disabled}
              onClick={props.onPrimary}
            >
              Delete
            </Button>
          </>
        }
      >
        <p>Delete 1 item?</p>
        {props.field}
      </View>
    );
  }

  it("starts on the primary action when the body has no control, and Enter there runs it", async () => {
    const onPrimary = vi.fn();
    const onCancel = vi.fn();
    render(<Confirm onPrimary={onPrimary} onCancel={onCancel} />);
    const primary = screen.getByRole("button", { name: "Delete" });
    await waitFor(() => expect(primary.ownerDocument.activeElement).toBe(primary));
    enter(screen.getByRole("dialog", { name: "Delete" }));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("submits the form once on Enter in a field", () => {
    const onSubmit = vi.fn();
    render(<Confirm onSubmit={onSubmit} field={<input aria-label="Name" />} />);
    enter(screen.getByRole("textbox", { name: "Name" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("leaves Enter to a text area, a focused other button and a key with a modifier", () => {
    const onSubmit = vi.fn();
    render(<Confirm onSubmit={onSubmit} field={<textarea aria-label="Notes" />} />);
    enter(screen.getByRole("textbox", { name: "Notes" }));
    enter(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete" }), { key: "Enter", ctrlKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does nothing on Enter while the primary action is disabled", () => {
    const onPrimary = vi.fn();
    render(<Confirm onPrimary={onPrimary} disabled />);
    enter(screen.getByRole("dialog", { name: "Delete" }));
    expect(onPrimary).not.toHaveBeenCalled();
  });

  it("still asks to close on Escape", () => {
    const onClose = vi.fn();
    render(<Confirm onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does nothing on Enter when no action is primary (answers that weigh the same)", () => {
    const onSkip = vi.fn();
    render(
      <View
        title="Conflict"
        onClose={() => undefined}
        actions={
          <>
            <Button onClick={onSkip}>Skip</Button>
            <Button>Overwrite</Button>
          </>
        }
      >
        <p>Exists</p>
      </View>,
    );
    enter(screen.getByRole("dialog", { name: "Conflict" }));
    expect(onSkip).not.toHaveBeenCalled();
  });
});
