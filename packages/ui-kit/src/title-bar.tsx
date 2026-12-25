import type { ReactNode } from "react";
import { cn } from "./cn.ts";
import { DRAG_REGION, HEADER_HEIGHT } from "./window-region.ts";

export interface TitleBarProps {
  /** The header's content: the app menu and the tab strips (each layout arranges its own). */
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * The app's header, one row (owner decision 2026-12-21), which is also the window's title bar when
 * the installed app runs with the Window Controls Overlay (ADR-0028): as tall as the title bar area
 * then and its bottom line taller (`HEADER_HEIGHT`), below its top inset (`--fd-titlebar-top`), and a drag region in its
 * empty parts. The OS draws its own window buttons over the insets the layout keeps free
 * (`--fd-titlebar-start`, `--fd-titlebar-end`); fdash never draws them. Without the overlay the
 * insets are zero and the height is the content's (the tab strip's).
 */
export function TitleBar({ children, className }: TitleBarProps) {
  return (
    <header
      className={cn(
        "box-content min-w-0 bg-tabs-bg pt-(--fd-titlebar-top) shadow-(--fd-header-line)",
        HEADER_HEIGHT,
        DRAG_REGION,
        className,
      )}
    >
      {children}
    </header>
  );
}
