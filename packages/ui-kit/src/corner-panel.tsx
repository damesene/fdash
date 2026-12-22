import * as Popover from "@radix-ui/react-popover";
import { type ReactNode, useRef } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { usePortalContainer } from "./ui-root.tsx";

export interface CornerPanelProps {
  /** The accessible name of the panel. */
  readonly label: string;
  readonly open: boolean;
  /** A pinned panel stays open when the user clicks elsewhere, and on Escape. */
  readonly pinned: boolean;
  /** A click elsewhere, or Escape, while not pinned: the owner closes the panel. */
  readonly onClose: () => void;
  /** What the panel rises from at the bottom (the jobs bar, or an empty strip while it is hidden). */
  readonly anchor: ReactNode;
  /**
   * The environment's Back (a phone's back gesture) closes the open panel first, as it closes a
   * sheet (`useBackEntry`); off by default, so the desktop's Back keeps navigating.
   */
  readonly closeOnBack?: boolean;
  /** The panel's content, which scrolls itself where it must (the panel does not scroll). */
  readonly children: ReactNode;
}

/**
 * A panel that rises from a control in the bottom-right corner (the jobs panel, owner decision
 * 2026-12-20): docked above it and aligned to its right edge, never a centred dialog. It is not
 * modal and does not take focus, so the file panels keep the keyboard, and focus moving elsewhere
 * (a dialog a job asks with) does not close it; clicking the control again toggles it through the
 * owner. The anchor's hit areas are clipped to it (they would reach past the window). At most about
 * 60 % of the screen high (less where the space above the anchor is smaller) and as wide as the
 * window allows up to `--fd-panel-width` (40rem), so on a phone the full width less the collision padding.
 */
export function CornerPanel({
  label,
  open,
  pinned,
  onClose,
  anchor,
  closeOnBack = false,
  children,
}: CornerPanelProps) {
  const container = usePortalContainer();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const keep = (event: { readonly target: EventTarget | null; preventDefault: () => void }) => {
    // The anchor (the jobs bar), and any other control of the panel (`aria-controls` naming an
    // element in it), handles its own clicks; a pinned panel ignores the rest.
    if (pinned || isToggle(event.target, anchorRef.current, contentRef.current)) event.preventDefault();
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
          ref={contentRef}
          aria-label={label}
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
          className="z-40 flex max-h-[min(60dvh,var(--radix-popover-content-available-height))] w-(--fd-panel-width) flex-col overflow-hidden rounded-t-md border border-b-0 border-border bg-surface text-fg shadow-md outline-none"
        >
          {closeOnBack ? <CloseOnBack onClose={onClose} /> : null}
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** While the panel is open, Back closes it (the entry goes when the panel closes otherwise). */
function CloseOnBack({ onClose }: { readonly onClose: () => void }) {
  useBackEntry(onClose);
  return null;
}

/** Whether a press lands on the panel's anchor or on a control naming an element inside it. */
function isToggle(
  target: EventTarget | null,
  anchor: HTMLElement | null,
  content: HTMLElement | null,
): boolean {
  if (!(target instanceof Element)) return false;
  if (anchor?.contains(target) === true) return true;
  const controls = target.closest("[aria-controls]")?.getAttribute("aria-controls");
  if (controls === null || controls === undefined || content === null) return false;
  const controlled = content.ownerDocument.getElementById(controls);
  return controlled !== null && content.contains(controlled);
}
