import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { usePortalContainer } from "./ui-root.tsx";

export interface DialogProps {
  /** The accessible name and visible heading. */
  readonly title: string;
  /** Escape, or a click on the backdrop: the owner closes the dialog by unmounting it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** "alertdialog" for a question that interrupts (a conflict, a confirmation). */
  readonly role?: "dialog" | "alertdialog";
  readonly className?: string;
}

/**
 * A modal dialog (brief 11.10), shown while mounted: the rest of the page is inert, Tab stays
 * inside, Escape asks the owner to close it and closing returns focus to where it was. Focus starts
 * on the element marked `data-autofocus`, else on the first control. It fits a 320 px viewport and
 * scrolls inside when its content is taller than the screen.
 */
export function Dialog({ title, onClose, children, role = "dialog", className }: DialogProps) {
  const container = usePortalContainer();
  const focus = useFocusReturn();
  useBackEntry(onClose);
  return (
    <RadixDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <RadixDialog.Portal container={container}>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-backdrop" />
        <RadixDialog.Content
          role={role}
          aria-describedby={undefined}
          {...focus}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 grid -translate-x-1/2 -translate-y-1/2 gap-3",
            "w-[min(32rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] overflow-auto",
            "rounded-lg border border-border bg-surface px-5 py-4 text-fg wrap-anywhere outline-none",
            className,
          )}
        >
          <RadixDialog.Title className="m-0 text-lg font-semibold">{title}</RadixDialog.Title>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** The buttons at the end of a dialog: right-aligned, wrapping on a narrow screen. */
export function DialogActions({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 coarse:gap-(--fd-control-gap)">{children}</div>;
}
