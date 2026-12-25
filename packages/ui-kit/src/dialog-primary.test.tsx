// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { HELD_KEY_GAP_MS } from "./dialog-primary.ts";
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
    readonly unasked?: boolean;
  }) {
    return (
      <View
        title="Delete"
        onClose={props.onClose ?? (() => undefined)}
        unasked={props.unasked === true}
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

  it("takes no repeats of a held Enter, on the primary action or elsewhere, but leaves them to a text area", () => {
    const onPrimary = vi.fn();
    render(<Confirm onPrimary={onPrimary} field={<textarea aria-label="Notes" />} />);
    // `false`: the browser does not press the focused button either.
    const held = (element: Element) => fireEvent.keyDown(element, { key: "Enter", repeat: true });
    expect(held(screen.getByRole("button", { name: "Delete" }))).toBe(false);
    expect(held(screen.getByRole("dialog", { name: "Delete" }))).toBe(false);
    expect(held(screen.getByRole("textbox", { name: "Notes" }))).toBe(true);
    expect(onPrimary).not.toHaveBeenCalled();
  });

  it("takes a press the system calls a repeat because a macro key never let go, but not a held key", () => {
    const onPrimary = vi.fn();
    render(<Confirm onPrimary={onPrimary} />);
    const view = screen.getByRole("dialog", { name: "Delete" });
    let time = new Event("now").timeStamp;
    const repeatAfter = (gap: number) => {
      time += gap;
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "timeStamp", { value: time });
      fireEvent(view, event);
      return onPrimary.mock.calls.length;
    };
    // Held since before the dialog opened, then down for the system although the user pressed anew.
    expect([500, 30, 30, HELD_KEY_GAP_MS].map(repeatAfter)).toEqual([0, 0, 0, 0]);
    expect([HELD_KEY_GAP_MS + 1, 30, HELD_KEY_GAP_MS + 1].map(repeatAfter)).toEqual([1, 1, 2]);
  });

  it("that opened unasked starts on itself and leaves Enter to the button", async () => {
    const onPrimary = vi.fn();
    render(<Confirm onPrimary={onPrimary} unasked />);
    const view = screen.getByRole("dialog", { name: "Delete" });
    await waitFor(() => expect(view.ownerDocument.activeElement).toBe(view));
    enter(view);
    expect(onPrimary).not.toHaveBeenCalled();
    // Not prevented: the browser presses the focused button.
    expect(enter(screen.getByRole("button", { name: "Delete" }))).toBe(true);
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
