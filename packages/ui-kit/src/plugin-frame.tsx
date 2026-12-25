import type { Ref } from "react";
import { cn } from "./cn.ts";

/** Where a frame is, in CSS pixels of the window. */
export interface FrameRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PluginFrameProps {
  /** The page's URL; it runs in a sandbox (`allow-scripts` only: an opaque origin, no cookies). */
  readonly src: string;
  /** The accessible name of the page (the viewer's title). */
  readonly label: string;
  readonly rect: FrameRect;
  /** Kept loaded but out of sight and reach; `rect` stays, so the page does not lay out again. */
  readonly hidden: boolean;
  /** The page's element, for its message channel. */
  readonly ref?: Ref<HTMLIFrameElement>;
  /** Focus moved into the page (the owner tells the page, `FrameHost.focusEntered`). */
  readonly onFocus?: () => void;
}

/**
 * A plugin's page in a sandboxed iframe, laid over the place that shows it (ADR-0038): an iframe
 * that is moved in the document loads again, so it stays where it was made and only its rectangle
 * changes. It lies over the app and under dialogs and menus, which come later in the document.
 */
export function PluginFrame({ src, label, rect, hidden, ref, onFocus }: PluginFrameProps) {
  return (
    <iframe
      ref={ref}
      src={src}
      title={label}
      // Scripts only: no same origin (the page cannot reach fdash's cookies or storage), no
      // forms, popups, top navigation or downloads. The server's CSP repeats the sandbox.
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      data-testid="viewer-page"
      inert={hidden}
      onFocus={onFocus}
      style={{
        "--frame-x": `${rect.x}px`,
        "--frame-y": `${rect.y}px`,
        "--frame-w": `${rect.width}px`,
        "--frame-h": `${rect.height}px`,
      }}
      className={cn(
        "fixed top-(--frame-y) left-(--frame-x) z-40 h-(--frame-h) w-(--frame-w) border-0 bg-surface",
        hidden && "invisible",
      )}
    />
  );
}
