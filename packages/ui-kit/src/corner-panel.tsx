import * as Popover from "@radix-ui/react-popover";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { useCovered } from "./covered-area.tsx";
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
 *
 * Opened from the keyboard (a key such as Alt+J, m6-accessibility item 1) it takes focus: the
 * element marked `data-autofocus` (the jobs list's roving row), and gives it back where it was
 * when it closes, or on Escape while pinned. Keys bound to the panel's own commands still work in
 * it (`KEY_PANEL_MARK`).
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
  // Portalled out of the layout, so a view over the window would not cover it.
  const covered = useCovered();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focus = useKeyboardFocus(anchorRef);
  const keep = (event: { readonly target: EventTarget | null; preventDefault: () => void }) => {
    // The anchor (the jobs bar), and any other control of the panel (`aria-controls` naming an
    // element in it), handles its own clicks; a pinned panel ignores the rest.
    if (pinned || isToggle(event.target, anchorRef.current, contentRef.current)) event.preventDefault();
  };
  return (
    <Popover.Root
      open={open && !covered}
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
          {...KEY_PANEL_MARK}
          onOpenAutoFocus={focus.onOpen}
          onCloseAutoFocus={focus.onClose}
          onPointerDownOutside={keep}
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (!pinned) return;
            event.preventDefault();
            focus.giveBack(contentRef.current);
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

/**
 * Marks a non-modal panel whose own commands' keys work while focus is in it (the app's key
 * listener reads it; other keys are left to the panel's controls, as in a dialog).
 */
const KEY_PANEL_MARK = { "data-key-panel": "" } as const;

/** Selects the element `KEY_PANEL_MARK` marks. */
export const KEY_PANEL_SELECTOR = "[data-key-panel]";

/**
 * The panel's focus: taken on an open from the keyboard (the last input before it was a key),
 * never on one from a pointer (the file panels keep the keyboard, owner decision 2026-12-20); given
 * back to the element that had it when the panel closes or `giveBack` is called.
 */
function useKeyboardFocus(anchor: RefObject<HTMLElement | null>) {
  const lastInput = useRef<"key" | "pointer">("pointer");
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const doc = anchor.current?.ownerDocument;
    if (doc === undefined) return undefined;
    const key = () => {
      lastInput.current = "key";
    };
    const pointer = () => {
      lastInput.current = "pointer";
    };
    doc.addEventListener("keydown", key, true);
    doc.addEventListener("pointerdown", pointer, true);
    return () => {
      doc.removeEventListener("keydown", key, true);
      doc.removeEventListener("pointerdown", pointer, true);
    };
  }, [anchor]);
  const giveBack = (content: HTMLElement | null) => {
    const element = previous.current;
    previous.current = null;
    if (element === null || !element.isConnected) return;
    const now = element.ownerDocument.activeElement;
    const inPanel = content !== null && now !== null && content.contains(now);
    if (now === null || now === element.ownerDocument.body || inPanel) element.focus({ preventScroll: true });
  };
  return {
    onOpen: (event: Event) => {
      event.preventDefault();
      const content = event.currentTarget;
      if (lastInput.current !== "key" || !(content instanceof HTMLElement)) return;
      const active = content.ownerDocument.activeElement;
      previous.current =
        active instanceof HTMLElement && active !== content.ownerDocument.body ? active : null;
      content.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    },
    onClose: (event: Event) => {
      event.preventDefault();
      giveBack(event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
    },
    giveBack,
  };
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
