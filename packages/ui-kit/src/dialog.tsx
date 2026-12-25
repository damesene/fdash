import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { DialogFrame, type DialogSlots } from "./dialog-frame.tsx";
import { useEnterRunsPrimary } from "./dialog-primary.ts";
import { useFocusReturn } from "./focus-return.ts";
import { usePortalContainer } from "./ui-root.tsx";

export interface DialogProps extends DialogSlots {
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
 * on the element marked `data-autofocus`, else on the first control of the body, else on the
 * primary action; Enter runs the primary action (`dialog-primary.ts`). It fits a 320 px viewport;
 * when its content is taller than the screen only the body scrolls, the title and the `actions`
 * stay in view (`DialogFrame`).
 */
export function Dialog({ title, onClose, children, role = "dialog", className, ...slots }: DialogProps) {
  const container = usePortalContainer();
  const focus = useFocusReturn(slots.unasked);
  const onKeyDown = useEnterRunsPrimary(slots.unasked);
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
          onKeyDown={onKeyDown}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col",
            "w-(--fd-dialog-width) max-h-(--fd-dialog-max-height) overflow-hidden",
            "rounded-lg border border-border bg-surface pt-4 text-fg wrap-anywhere outline-none",
            className,
          )}
        >
          <DialogFrame title={title} titleClassName="text-lg font-semibold" inset="px-5" {...slots}>
            {children}
          </DialogFrame>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
