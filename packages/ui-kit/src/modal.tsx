import type { ReactNode } from "react";
import { Dialog } from "./dialog.tsx";
import { Sheet } from "./sheet.tsx";
import { useInputDensity } from "./ui-root.tsx";

export interface ModalProps {
  /** The accessible name and visible heading. */
  readonly title: string;
  /** Escape, or a click or tap outside: the owner closes it by unmounting it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/**
 * A modal view that suits the input: a bottom `Sheet` on coarse input (a finger), a centred
 * `Dialog` on fine input. Apps use it instead of choosing between the two themselves.
 */
export function Modal({ title, onClose, children }: ModalProps) {
  const Container = useInputDensity() === "coarse" ? Sheet : Dialog;
  return (
    <Container title={title} onClose={onClose}>
      {children}
    </Container>
  );
}
