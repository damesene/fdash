import { type ReactNode, type Ref, useId } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { Banner } from "./banner.tsx";
import { cn } from "./cn.ts";
import { useFocusBack } from "./focus-return.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { DRAG_REGION, HEADER_HEIGHT, TITLE_BAR_INSETS } from "./window-region.ts";

export interface ViewerFrameProps {
  /** The visible heading and accessible name: what is shown (the file's name). */
  readonly title: string;
  /** The close button's name. */
  readonly closeLabel: string;
  /** The close button or Back: the owner closes it by unmounting it. */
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
  /** The place of the page, filling what the header leaves (a column's flexible child). */
  readonly children: ReactNode;
}

/**
 * A view that covers the window (brief 8.7 viewers), shown while mounted: a header with the title,
 * the `tools` and Close, and the place of its page. It is a region, not a modal dialog, as a modal
 * makes everything outside it unreachable, the page's frame included (ADR-0038); the owner makes
 * what it covers `inert`. Focus goes back to where it was when the view goes away.
 *
 * Its header covers the app's, so under the Window Controls Overlay it is the window's title bar
 * (ADR-0028): its controls and the title end before the OS buttons, the rest of it drags the window.
 */
export function ViewerFrame({
  title,
  closeLabel,
  onClose,
  tools,
  failure,
  closeRef,
  children,
}: ViewerFrameProps) {
  const heading = useId();
  useFocusBack();
  useBackEntry(onClose);
  return (
    <section aria-labelledby={heading} className="fixed inset-0 z-40 flex flex-col bg-surface text-fg">
      <header
        className={cn(
          "flex shrink-0 border-b border-border bg-header-bg",
          // As high as the title bar area, so not there in a browser tab: the title bar's
          // colour, which the box of the OS buttons has too.
          "bg-linear-to-r from-tabs-bg to-tabs-bg bg-no-repeat bg-size-[100%_var(--fd-header-min-height)]",
          HEADER_HEIGHT,
          TITLE_BAR_INSETS,
          DRAG_REGION,
        )}
      >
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
