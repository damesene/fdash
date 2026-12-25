import * as RadixDialog from "@radix-ui/react-dialog";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { useFocusReturn } from "./focus-return.ts";

/** How long the drawer slides to rest when no finger let it go (opened or closed by a command). */
const DRAWER_SETTLE_MS = 240;

export interface DrawerProps {
  /** The accessible name of the drawer. */
  readonly label: string;
  /** Whether the drawer rests open (the owner's state). */
  readonly open: boolean;
  /**
   * How far a finger has moved the drawer from where it rests, in pixels (positive: to the right,
   * towards open); `null` while no finger holds it. A closed drawer shows while a finger pulls it.
   */
  readonly drag: number | null;
  /** How long the slide to rest takes after the finger let go, in milliseconds. */
  readonly settleMs?: number;
  /**
   * Escape, Back, a press on the scrim or outside the drawer (the header): the owner closes it by
   * setting `open` to false.
   */
  readonly onClose: () => void;
  /** The drawer's panel (the owner follows a finger on it and reads its width). */
  readonly panelRef?: (element: HTMLElement | null) => void;
  /** What the drawer holds; it scrolls itself where it must. */
  readonly content: ReactNode;
  /** What the drawer slides over: a column filling the rest of its column parent. */
  readonly children: ReactNode;
}

/**
 * A drawer that slides in from the left over `children` (the phone's places drawer, owner decision
 * 2026-12-22): `--fd-drawer-width` wide, the rest of `children` showing under a scrim
 * (`--fd-drawer-scrim`). It follows a finger (`drag`) and slides to rest when it lets go. While it
 * is open, `children` are inert, so only the drawer and what lies outside the host (the header)
 * can be reached; it is a dialog named `label` that takes focus and gives it back when it closes,
 * and closes on Escape, the environment's Back (`useBackEntry`) and a press outside it. It is not
 * modal to the rest of the page: a press on the header (a tab) closes it and acts.
 */
export function Drawer({ label, open, drag, settleMs, onClose, panelRef, content, children }: DrawerProps) {
  const held = drag !== null;
  const [present, setPresent] = useState(open || held);
  const [entered, setEntered] = useState(false);
  const [width, setWidth] = useState(0);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const focus = useFocusReturn();
  const settle = settleMs ?? DRAWER_SETTLE_MS;
  if ((open || held) && !present) setPresent(true);

  // Drawn closed first, then at rest, so a drawer opened without a finger slides in.
  useEffect(() => {
    if (!present) return undefined;
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [present]);

  // Once closed and let go, it stays until it has slid out.
  useEffect(() => {
    if (open || held || !present) return undefined;
    const timer = setTimeout(() => {
      setPresent(false);
      setEntered(false);
    }, settle);
    return () => clearTimeout(timer);
  }, [open, held, present, settle]);

  useEffect(() => {
    if (panel === null) return undefined;
    setWidth(panel.offsetWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => setWidth(panel.offsetWidth));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panel]);

  const latestPanelRef = useRef(panelRef);
  latestPanelRef.current = panelRef;
  // Stable, so the panel is reported once when it comes and once when it goes.
  const attach = useCallback((element: HTMLDivElement | null) => {
    setPanel(element);
    latestPanelRef.current?.(element);
  }, []);

  const atRest = open && entered;
  // Sliding out after it closed: touches go to what it uncovers at once (a new swipe, a tap).
  const leaving = !open && !held ? "" : undefined;
  const shown = held ? Math.min(width, Math.max(0, (open ? width : 0) + drag)) : atRest ? width : 0;
  const shift = width > 0 ? `${shown - width}px` : atRest ? "0px" : "-100%";
  const progress = width > 0 ? shown / width : atRest ? 1 : 0;

  return (
    // Not `isolate`: the scrim and the drawer lie over a plugin's page, which is beside the layout.
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      style={{ "--drawer-shift": shift, "--drawer-shown": progress, "--drawer-settle": `${settle}ms` }}
    >
      <div inert={open} className="isolate flex min-h-0 min-w-0 flex-1 flex-col *:shrink-0">
        {children}
      </div>
      {present ? (
        <RadixDialog.Root
          open
          modal={false}
          onOpenChange={(next) => {
            if (!next) onClose();
          }}
        >
          <div
            aria-hidden="true"
            data-held={held ? "" : undefined}
            data-leaving={leaving}
            className="absolute inset-0 z-10 bg-drawer-scrim opacity-(--drawer-shown) transition-opacity duration-(--drawer-settle) ease-out data-held:transition-none motion-reduce:transition-none data-leaving:pointer-events-none"
          />
          <RadixDialog.Content
            ref={attach}
            aria-describedby={undefined}
            {...focus}
            // Focus moving elsewhere (a dialog a command opens) leaves the drawer open.
            onFocusOutside={(event) => event.preventDefault()}
            data-held={held ? "" : undefined}
            data-leaving={leaving}
            className="absolute inset-y-0 left-0 z-20 flex w-(--fd-drawer-width) max-w-full touch-pan-y touch-pinch-zoom translate-x-(--drawer-shift) flex-col overflow-hidden border-r border-border bg-surface text-fg shadow-md transition-[translate] duration-(--drawer-settle) ease-out outline-none data-held:transition-none motion-reduce:transition-none data-leaving:pointer-events-none"
          >
            <RadixDialog.Title className="sr-only">{label}</RadixDialog.Title>
            {open ? <CloseOnBack onClose={onClose} /> : null}
            {content}
          </RadixDialog.Content>
        </RadixDialog.Root>
      ) : null}
    </div>
  );
}

/** While the drawer is open, Back closes it (the entry goes when it closes otherwise). */
function CloseOnBack({ onClose }: { readonly onClose: () => void }) {
  useBackEntry(onClose);
  return null;
}
