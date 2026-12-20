import { type ReactNode, useEffect, useId, useRef } from "react";

export interface ModalDialogProps {
  readonly title: string;
  /** Escape and the close request of the browser. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly role?: "dialog" | "alertdialog";
}

/**
 * A modal `<dialog>` (brief 11.10): the rest of the page is inert (Tab stays inside, the app keymap
 * sees a dialog), Escape asks the owner to close it, and closing returns focus to where it was.
 * Focus starts on the element marked `data-autofocus`, else on the first control.
 */
export function ModalDialog({ title, onClose, children, role }: ModalDialogProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return undefined;
    // The browser restores focus only when `close()` runs while the dialog is still in the page;
    // React removes it first, so the element focused before opening is focused again here (M2-25).
    const previous = element.ownerDocument.activeElement;
    if (!element.open) element.showModal();
    // `showModal` focuses the first control; a dialog names a better start with `data-autofocus`
    // (React's `autoFocus` runs before the dialog is modal, so it would be overridden).
    element.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      {...(role === "alertdialog" ? { role } : {})}
      className="fd-dialog"
      onCancel={(event) => {
        // Escape: the owner closes the dialog itself, so its state stays the source of truth.
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
