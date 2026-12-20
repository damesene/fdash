import * as Popover from "@radix-ui/react-popover";
import { type ReactNode, useRef } from "react";
import { usePortalContainer } from "./ui-root.tsx";

export interface CornerPanelProps {
  /** The accessible name of the panel. */
  readonly title: string;
  readonly open: boolean;
  /** A pinned panel stays open when the user clicks elsewhere, and on Escape. */
  readonly pinned: boolean;
  /** A click elsewhere, or Escape, while not pinned: the owner closes the panel. */
  readonly onClose: () => void;
  /** The control the panel rises from (its toggle), at the bottom-right corner. */
  readonly anchor: ReactNode;
  readonly children: ReactNode;
}

/**
 * A panel that rises from a control in the bottom-right corner (the jobs panel, owner decision
 * 2026-12-20): docked above it and aligned to its right edge, never a centred dialog. It is not
 * modal and does not take focus, so the file panels keep the keyboard, and focus moving elsewhere
 * (a dialog a job asks with) does not close it; clicking the control again toggles it through the
 * owner. The control's hit area is clipped to the panel's corner (it would reach past the window).
 */
export function CornerPanel({ title, open, pinned, onClose, anchor, children }: CornerPanelProps) {
  const container = usePortalContainer();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const keep = (event: { readonly target: EventTarget | null; preventDefault: () => void }) => {
    const target = event.target;
    // The toggle handles its own clicks; a pinned panel ignores the rest.
    if (pinned || (target instanceof Node && anchorRef.current?.contains(target) === true)) {
      event.preventDefault();
    }
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Popover.Anchor asChild>
        <span ref={anchorRef} className="flex overflow-hidden">
          {anchor}
        </span>
      </Popover.Anchor>
      <Popover.Portal container={container}>
        <Popover.Content
          aria-label={title}
          side="top"
          align="end"
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerDownOutside={keep}
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (pinned) event.preventDefault();
          }}
          className="z-40 grid max-h-[min(60vh,var(--radix-popover-content-available-height))] w-[min(40rem,calc(100vw-1rem))] overflow-auto rounded-t-md border border-b-0 border-border bg-surface text-fg shadow-md outline-none"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
