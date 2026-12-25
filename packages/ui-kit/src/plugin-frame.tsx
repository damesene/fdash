import { type Ref, useState } from "react";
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
  /**
   * Out of reach while in sight: `pointer` lets nothing of the pointer reach it (a drag goes on over it), `all`
   * keeps the focus out as well (a drawer lies over it).
   */
  readonly shield?: "pointer" | "all";
  /** Files dragged over it can be dropped there now: it is outlined, as its own content hides what is under it. */
  readonly dropOver?: boolean;
  /** It lies over the layout, on a view over the whole window; else only over the panel it is in. */
  readonly overWindow?: boolean;
  /** The element's id, for the view that names it as its own (`aria-owns`). */
  readonly id?: string;
  /** The page's element, for its message channel. */
  readonly ref?: Ref<HTMLIFrameElement>;
  /** Focus moved into the page (the owner tells the page, `FrameHost.focusEntered`). */
  readonly onFocus?: () => void;
  /** Tab went on past the page's last control, or Shift+Tab before its first. */
  readonly onTabOut?: () => void;
}

/**
 * A plugin's page in a sandboxed iframe, laid over the place that shows it (ADR-0038): an iframe
 * that is moved in the document loads again, so it stays where it was made and only its rectangle
 * changes. It lies right above its panel, so drawers, the jobs panel, menus and dialogs lie over it.
 *
 * Its place in the document says nothing about its place on screen, so Tab does not reach it by itself
 * (its slot hands it the focus), and a guard on each side catches the focus as it leaves.
 */
export function PluginFrame(props: PluginFrameProps) {
  const {
    src,
    label,
    rect,
    hidden,
    shield,
    dropOver = false,
    overWindow = false,
    id,
    ref,
    onFocus,
    onTabOut,
  } = props;
  const [focused, setFocused] = useState(false);
  // biome-ignore lint/a11y/noStaticElementInteractions: it has the focus only until it hands it on.
  const guard = <span tabIndex={focused ? 0 : -1} onFocus={onTabOut} className="fixed" />;
  return (
    <>
      {guard}
      <iframe
        id={id}
        ref={ref}
        src={src}
        title={label}
        // Scripts only: no same origin (the page cannot reach fdash's cookies or storage), no
        // forms, popups, top navigation or downloads. The server's CSP repeats the sandbox.
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        data-testid="viewer-page"
        // Reached through its slot, not from where it is in the document; with the focus in it an
        // ordinary frame, as its content must be focusable then.
        tabIndex={focused ? 0 : -1}
        inert={hidden || shield === "all"}
        onFocus={() => {
          setFocused(true);
          onFocus?.();
        }}
        onBlur={() => setFocused(false)}
        style={{
          "--frame-x": `${rect.x}px`,
          "--frame-y": `${rect.y}px`,
          "--frame-w": `${rect.width}px`,
          "--frame-h": `${rect.height}px`,
        }}
        className={cn(
          "fixed top-(--frame-y) left-(--frame-x) h-(--frame-h) w-(--frame-w) border-0 bg-surface",
          overWindow ? "z-40" : "z-0",
          hidden && "invisible",
          dropOver && "outline-2 -outline-offset-2 outline-drop-outline outline-dashed",
          shield !== undefined && "pointer-events-none",
        )}
      />
      {guard}
    </>
  );
}
