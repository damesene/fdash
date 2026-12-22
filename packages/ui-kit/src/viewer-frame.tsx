import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode, Ref } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { usePortalContainer } from "./ui-root.tsx";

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
   * Whether the page is painted yet (default true). The owner keeps it hidden until the page has its
   * theme, so it never flashes unstyled; it keeps its size and focus meanwhile.
   */
  readonly pageShown?: boolean;
  /** Controls of the header besides Close (switching to another viewer). */
  readonly tools?: ReactNode;
}

/**
 * A plugin page that fills the window (brief 8.7 viewers), shown while mounted: a header with the
 * title, the `tools` and Close, and the page in a sandboxed iframe that takes the focus. The page
 * hands keys the app owns (Escape) and the focus back over its message channel; the rest of the
 * app is inert meanwhile and gets the focus back on close.
 */
export function ViewerFrame({
  title,
  src,
  frameLabel,
  closeLabel,
  onClose,
  frameRef,
  tools,
  pageShown = true,
}: ViewerFrameProps) {
  const container = usePortalContainer();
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
          <header className="flex h-(--fd-header-height) shrink-0 items-center gap-2 border-b border-border bg-header-bg px-2">
            <RadixDialog.Title className="m-0 min-w-0 flex-1 truncate px-2 text-base font-semibold">
              {title}
            </RadixDialog.Title>
            {tools}
            <IconButton label={closeLabel} variant="ghost" onClick={onClose}>
              <Icon name="dismiss" />
            </IconButton>
          </header>
          <iframe
            ref={frameRef}
            src={src}
            title={frameLabel}
            // Scripts only: no same origin (the page cannot reach fdash's cookies or storage), no
            // forms, popups, top navigation or downloads. The server's CSP repeats the sandbox.
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            data-autofocus=""
            data-testid="viewer-page"
            className={cn("min-h-0 w-full flex-1 border-0 bg-surface", !pageShown && "opacity-0")}
          />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
