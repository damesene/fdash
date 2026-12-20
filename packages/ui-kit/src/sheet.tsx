import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { usePortalContainer } from "./ui-root.tsx";

export interface SheetProps {
  /** The accessible name and visible heading. */
  readonly title: string;
  /** Escape, or a tap on the backdrop: the owner closes the sheet by unmounting it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * A modal bottom sheet for touch layouts: a dialog docked to the bottom edge, full width, at most
 * 85 % of the screen high and scrolling inside. Same focus and Escape behaviour as `Dialog`.
 */
export function Sheet({ title, onClose, children, className }: SheetProps) {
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
          aria-describedby={undefined}
          {...focus}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 grid max-h-[85dvh] gap-2 overflow-auto",
            "rounded-t-lg border border-b-0 border-border bg-surface px-3 pt-3 pb-4 text-fg wrap-anywhere",
            "outline-none",
            className,
          )}
        >
          <RadixDialog.Title className="m-0 text-base font-semibold">{title}</RadixDialog.Title>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
