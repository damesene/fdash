import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { DialogFrame, type DialogSlots } from "./dialog-frame.tsx";
import { useEnterRunsPrimary } from "./dialog-primary.ts";
import { useFocusReturn } from "./focus-return.ts";
import { usePortalContainer } from "./ui-root.tsx";

export interface SheetProps extends DialogSlots {
  /** The accessible name and visible heading. */
  readonly title: string;
  /** Escape, or a tap on the backdrop: the owner closes the sheet by unmounting it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** "alertdialog" for a question that interrupts (a conflict, a confirmation). */
  readonly role?: "dialog" | "alertdialog";
  readonly className?: string;
}

/**
 * A modal bottom sheet for touch layouts: a dialog docked to the bottom edge, full width, at most
 * 85 % of the screen high; only its body scrolls, the title and the `actions` stay in view. Same
 * focus and Escape behaviour as `Dialog`.
 */
export function Sheet({ title, onClose, children, role = "dialog", className, ...slots }: SheetProps) {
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
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-hidden",
            "rounded-t-lg border border-b-0 border-border bg-surface pt-3 text-fg wrap-anywhere",
            "outline-none",
            className,
          )}
        >
          <DialogFrame title={title} titleClassName="text-base font-semibold" inset="px-3" {...slots}>
            {children}
          </DialogFrame>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
