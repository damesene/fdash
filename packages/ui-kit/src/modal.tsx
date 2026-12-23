import type { ReactNode } from "react";
import { Dialog } from "./dialog.tsx";
import type { DialogSlots } from "./dialog-frame.tsx";
import { Sheet } from "./sheet.tsx";
import { useInputDensity } from "./ui-root.tsx";

export interface ModalProps extends DialogSlots {
  /** The accessible name and visible heading. */
  readonly title: string;
  /** Escape, or a click or tap outside: the owner closes it by unmounting it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** "alertdialog" for a question that interrupts (a conflict, a confirmation). */
  readonly role?: "dialog" | "alertdialog";
  /** A wider dialog on fine input, for a table (a sheet is as wide as the screen anyway). */
  readonly wide?: boolean;
}

/**
 * A modal view that suits the input: a bottom `Sheet` on coarse input (a finger), a centred
 * `Dialog` on fine input. Apps use it instead of choosing between the two themselves.
 */
export function Modal({ title, onClose, children, role = "dialog", wide = false, ...slots }: ModalProps) {
  if (useInputDensity() === "coarse") {
    return (
      <Sheet title={title} onClose={onClose} role={role} {...slots}>
        {children}
      </Sheet>
    );
  }
  return (
    <Dialog
      title={title}
      onClose={onClose}
      role={role}
      {...(wide ? { className: "w-(--fd-dialog-wide-width)" } : {})}
      {...slots}
    >
      {children}
    </Dialog>
  );
}
