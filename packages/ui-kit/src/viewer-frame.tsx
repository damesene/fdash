import * as RadixDialog from "@radix-ui/react-dialog";
import { type ReactNode, type Ref, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { Banner } from "./banner.tsx";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { usePortalContainer } from "./ui-root.tsx";
import { DRAG_REGION, HEADER_HEIGHT, TITLE_BAR_INSETS } from "./window-region.ts";

export interface ViewerFrameProps {
  /** The visible heading and accessible name: what is shown (the file's name). */
  readonly title: string;
  /** The page's URL; it runs in a sandbox (`allow-scripts` only: an opaque origin, no cookies). */
  readonly src: string;
  /** The accessible name of the page (the viewer's title). */
  readonly frameLabel: string;
  /** The close button's name. */
  readonly closeLabel: string;
  /** Escape outside the page, the close button or Back: the owner closes it by unmounting it. */
  readonly onClose: () => void;
  /** The page's element, for its message channel. */
  readonly frameRef?: Ref<HTMLIFrameElement>;
  /**
   * The page did not start (its files did not load): the message, shown above it with a Retry
   * action that loads the page again in a new frame.
   */
  readonly failure?: { readonly message: string; readonly retryLabel: string };
  /** Controls of the header besides Close (switching to another viewer). */
  readonly tools?: ReactNode;
  /** Focus moved into the page (the owner tells the page, `FrameHost.focusEntered`). */
  readonly onFrameFocus?: () => void;
  /** The Close button, where focus goes when the page hands it back (m6-accessibility item 14). */
  readonly closeRef?: Ref<HTMLButtonElement>;
}

/**
 * A plugin page that fills the window (brief 8.7 viewers), shown while mounted: a header with the
 * title, the `tools` and Close, and the page in a sandboxed iframe that takes the focus. The page
 * hands keys the app owns (Escape) and the focus back over its message channel; the rest of the
 * app is inert meanwhile and gets the focus back on close.
 *
 * Its header covers the app's, so under the Window Controls Overlay it is the window's title bar
 * (ADR-0028): its controls and the title end before the OS buttons, the rest of it drags the window.
 */
export function ViewerFrame({
  title,
  src,
  frameLabel,
  closeLabel,
  onClose,
  frameRef,
  tools,
  failure,
  onFrameFocus,
  closeRef,
}: ViewerFrameProps) {
  const container = usePortalContainer();
  // Retry makes a new frame element: a fresh document and window, and a new channel for it.
  const [attempt, setAttempt] = useState(0);
  const focus = useFocusReturn();
  useBackEntry(onClose);
  return (
    <RadixDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <RadixDialog.Portal container={container}>
        <RadixDialog.Content
          aria-describedby={undefined}
          {...focus}
          className="fixed inset-0 z-40 flex flex-col bg-surface text-fg outline-none"
        >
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
              <RadixDialog.Title className="m-0 min-w-0 flex-1 truncate px-2 text-base font-semibold">
                {title}
              </RadixDialog.Title>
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
            <Banner
              message={failure.message}
              actionLabel={failure.retryLabel}
              onAction={() => setAttempt((count) => count + 1)}
            />
          )}
          <iframe
            key={attempt}
            ref={frameRef}
            src={src}
            title={frameLabel}
            // Scripts only: no same origin (the page cannot reach fdash's cookies or storage), no
            // forms, popups, top navigation or downloads. The server's CSP repeats the sandbox.
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            data-autofocus=""
            data-testid="viewer-page"
            onFocus={onFrameFocus}
            className="min-h-0 w-full flex-1 border-0 bg-surface"
          />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
