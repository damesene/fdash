import { type FocusEvent, type ReactNode, type Ref, useId } from "react";
import { Banner } from "./banner.tsx";
import { BUTTON_ROW_MARK } from "./button-rows.ts";
import { cn } from "./cn.ts";
import { FOCUS_RING_INSET } from "./focus-ring.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { barClass } from "./path-bar.tsx";
import { DRAG_REGION, HEADER_HEIGHT, TITLE_BAR_INSETS } from "./window-region.ts";

export interface ViewerFrameProps {
  /** Where it is: in the panel of its tab, or alone in a window of its own. */
  readonly form: "panel" | "window";
  /** Its panel is the active one (the header is tinted like a path row). */
  readonly active: boolean;
  /** The visible heading and accessible name: what is shown (the file's name). */
  readonly title: string;
  /** The header's Close, for a page whose header has one. */
  readonly close?: { readonly label: string; readonly onClose: () => void };
  /** The page did not start (its files did not load): the message and Retry, shown above it. */
  readonly failure?: {
    readonly message: string;
    readonly retryLabel: string;
    readonly onRetry: () => void;
  };
  /** Controls of the header, before Close. */
  readonly tools?: ReactNode;
  /** The header, where focus goes when the page hands it back (`focusFrameHeader`). */
  readonly headerRef?: Ref<HTMLElement>;
  /** The focus came to one of its controls. */
  readonly onFocus?: () => void;
  /** The focus left it. */
  readonly onBlur?: () => void;
  /** The place of the page, filling what the header leaves (a column's flexible child). */
  readonly children: ReactNode;
}

/** The header in a window of its own is that window's title bar (ADR-0028). */
const WINDOW_HEADER = cn(
  "flex shrink-0 border-b border-border bg-header-bg",
  // As high as the title bar area, so not there in a browser tab: the title bar's
  // colour, which the box of the OS buttons has too.
  "bg-linear-to-r from-tabs-bg to-tabs-bg bg-no-repeat bg-size-[100%_var(--fd-header-min-height)]",
  HEADER_HEIGHT,
  TITLE_BAR_INSETS,
  DRAG_REGION,
);

/**
 * A plugin's page in a tab (brief 8.7): a header with its name, the `tools` and maybe Close, and the place of
 * the page. It fills the panel of its tab, or a window of its own. It is a region, not a modal dialog, as a
 * modal makes everything outside it unreachable, the page's frame included (ADR-0038).
 *
 * In a window of its own its header is the title bar (ADR-0028): its controls and the title end before the OS
 * buttons, the rest of it drags the window.
 */
export function ViewerFrame(props: ViewerFrameProps) {
  const { form, active, title, close, tools, failure, headerRef, onFocus, onBlur, children } = props;
  const heading = useId();
  const left = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
  };
  return (
    <section
      aria-labelledby={heading}
      onFocus={onFocus}
      onBlur={left}
      className={cn(
        "flex min-h-0 min-w-0 flex-col text-fg",
        form === "window" ? "fixed inset-0 bg-surface" : "h-full",
      )}
    >
      <header
        {...BUTTON_ROW_MARK}
        {...(headerRef === undefined ? {} : { ref: headerRef })}
        className={form === "window" ? WINDOW_HEADER : barClass(active)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2">
          <h2
            id={heading}
            // No stop of its own: the focus comes here only where the header has no button (`focusFrameHeader`).
            tabIndex={-1}
            className={cn("m-0 min-w-0 flex-1 truncate px-2 text-base font-semibold", FOCUS_RING_INSET)}
          >
            {title}
          </h2>
          {tools}
          {close === undefined ? null : (
            <IconButton label={close.label} variant="ghost" onClick={close.onClose}>
              <Icon name="dismiss" />
            </IconButton>
          )}
        </div>
      </header>
      {failure === undefined ? null : (
        <Banner message={failure.message} actionLabel={failure.retryLabel} onAction={failure.onRetry} />
      )}
      {children}
    </section>
  );
}

/** Puts the focus on the last control of a frame's header, the one beside the page, or on its heading when it has none. */
export function focusFrameHeader(header: HTMLElement): void {
  const last = [...header.querySelectorAll<HTMLElement>("button")].at(-1);
  (last ?? header.querySelector<HTMLElement>("h2"))?.focus();
}
