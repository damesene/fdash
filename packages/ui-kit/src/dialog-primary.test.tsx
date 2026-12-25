// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { HELD_KEY_GAP_MS } from "./held-enter.ts";
import { Sheet } from "./sheet.tsx";
import { UiRoot } from "./ui-root.tsx";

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

  describe("in the app", () => {
    let time = 0;
    /** A key-down `gap` ms after the last one, on `target`. */
    const press = (target: Element, gap: number, repeat: boolean, key = "Enter") => {
      time += gap;
      const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
      Object.defineProperty(event, "timeStamp", { value: time });
      fireEvent(target, event);
    };
    const app = (dialog: ReactNode) => (
      <UiRoot input="fine" theme="light">
        <input aria-label="List" />
        {dialog}
      </UiRoot>
    );

    it("takes no Enter held since before the view was there, however late it opens", () => {
      const onPrimary = vi.fn();
      const { rerender } = render(app(null));
      const list = screen.getByRole("textbox", { name: "List" });
      press(list, 5000, false);
      for (const gap of [HELD_KEY_GAP_MS, 30, 30]) press(list, gap, true);
      rerender(app(<Confirm onPrimary={onPrimary} />));
      const view = screen.getByRole("dialog", { name: "Delete" });
      for (const gap of [30, 30, HELD_KEY_GAP_MS]) press(view, gap, true);
      expect(onPrimary).not.toHaveBeenCalled();
    });

    it("takes the press of a macro key that never let go at once, although the system calls it a repeat", () => {
      const onPrimary = vi.fn();
      const { rerender } = render(app(null));
      const list = screen.getByRole("textbox", { name: "List" });
      press(list, 5000, false);
      press(list, 5000, false, "F8");
      rerender(app(<Confirm onPrimary={onPrimary} />));
      const view = screen.getByRole("dialog", { name: "Delete" });
      press(view, 50, true);
      expect(onPrimary).toHaveBeenCalledTimes(1);
      press(view, 30, true);
      expect(onPrimary).toHaveBeenCalledTimes(1);
      press(view, HELD_KEY_GAP_MS + 1, true);
      expect(onPrimary).toHaveBeenCalledTimes(2);
    });

    it("takes an Enter that follows another key at once, however short the time since the last Enter", () => {
      const onPrimary = vi.fn();
      const { rerender } = render(app(null));
      const list = screen.getByRole("textbox", { name: "List" });
      press(list, 5000, true);
      press(list, 50, false, "F8");
      rerender(app(<Confirm onPrimary={onPrimary} />));
      press(screen.getByRole("dialog", { name: "Delete" }), 50, true);
      expect(onPrimary).toHaveBeenCalledTimes(1);
    });

    it("stops listening when the app goes away", () => {
      const { container, unmount } = render(app(null));
      const removed = vi.spyOn(container.ownerDocument, "removeEventListener");
      unmount();
      expect(removed).toHaveBeenCalledWith("keydown", expect.any(Function), true);
      removed.mockRestore();
    });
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
