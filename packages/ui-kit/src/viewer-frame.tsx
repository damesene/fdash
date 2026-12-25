import { type FocusEvent, type ReactNode, type Ref, useId } from "react";
import { Banner } from "./banner.tsx";
import { cn } from "./cn.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { barClass } from "./path-bar.tsx";
import { DRAG_REGION, HEADER_HEIGHT, TITLE_BAR_INSETS } from "./window-region.ts";

export interface ViewerFrameProps {
  /** Where it is: in the panel of its tab, or over the whole window. */
  readonly form: "panel" | "window";
  /** Its panel is the active one (the header is tinted like a path row). */
  readonly active: boolean;
  /** The visible heading and accessible name: what is shown (the file's name). */
  readonly title: string;
  /** The close button's name. */
  readonly closeLabel: string;
  readonly onClose: () => void;
  /** The page did not start (its files did not load): the message and Retry, shown above it. */
  readonly failure?: {
    readonly message: string;
    readonly retryLabel: string;
    readonly onRetry: () => void;
  };
  /** Controls of the header besides Close (switching to another viewer). */
  readonly tools?: ReactNode;
  /** The Close button, where focus goes when the page hands it back (m6-accessibility item 14). */
  readonly closeRef?: Ref<HTMLButtonElement>;
  /** The focus came to one of its controls. */
  readonly onFocus?: () => void;
  /** The focus left it. */
  readonly onBlur?: () => void;
  /** The place of the page, filling what the header leaves (a column's flexible child). */
  readonly children: ReactNode;
}

/** The header over the window is the window's title bar (ADR-0028) in place of the app's, which it covers. */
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
 * A file in a viewer (brief 8.7): a header with its name, the `tools` and Close, and the place of the
 * viewer's page. It fills the panel of its tab, or the whole window (the owner then makes what it covers
 * unreachable, `CoveredArea`). It is a region, not a modal dialog, as a modal makes everything outside it
 * unreachable, the page's frame included (ADR-0038).
 *
 * Over the window its header is the title bar (ADR-0028): its controls and the title end before the OS
 * buttons, the rest of it drags the window.
 */
export function ViewerFrame(props: ViewerFrameProps) {
  const { form, active, title, closeLabel, onClose, tools, failure, closeRef, onFocus, onBlur, children } =
    props;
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
        form === "window" ? "fixed inset-0 z-40 bg-surface" : "h-full",
      )}
    >
      <header className={form === "window" ? WINDOW_HEADER : barClass(active)}>
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2">
          <h2 id={heading} className="m-0 min-w-0 flex-1 truncate px-2 text-base font-semibold">
            {title}
          </h2>
          {tools}
          <IconButton
            label={closeLabel}
            variant="ghost"
            onClick={onClose}
            {...(closeRef === undefined ? {} : { ref: closeRef })}
          >
            <Icon name="dismiss" />
          </IconButton>
        </div>
      </header>
      {failure === undefined ? null : (
        <Banner message={failure.message} actionLabel={failure.retryLabel} onAction={failure.onRetry} />
      )}
      {children}
    </section>
  );
}
