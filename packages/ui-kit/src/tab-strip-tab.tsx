import type { MouseEvent, PointerEvent } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { FileTypeIcon } from "./file-type-icon.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { type MenuAnchor, pointAnchor } from "./menu.tsx";
import type { TabStripTab } from "./tab-strip-types.ts";

export interface StripTabProps {
  readonly tab: TabStripTab;
  /** The strip's active tab. */
  readonly selected: boolean;
  /** The active tab of the active panel: accent-tinted, with the accent line (desktop). */
  readonly current: boolean;
  /** A thin separator before it: it and the tab before it are both inactive (desktop). */
  readonly separated: boolean;
  /** The drop target of a drag. */
  readonly dropTarget: boolean;
  readonly lockedLabel: string;
  /** The close button's name for a tab title, e.g. "Close dst". */
  readonly closeLabel: (title: string) => string;
  readonly onActivate: (tabId: string) => void;
  readonly onPress: (tabId: string) => void;
  readonly onMenu?: ((tabId: string, anchor?: MenuAnchor) => void) | undefined;
  readonly onClose?: ((tabId: string) => void) | undefined;
  readonly tabRef?: ((tabId: string, element: HTMLElement | null) => void) | undefined;
}

/**
 * One tab of a `TabStrip` (owner decision 2026-12-21): a browser tab with a mouse (rounded top
 * corners; the active one joins its path row below, in the active panel tinted with an accent line
 * on top), a pill with a finger (the shown one accent-tinted). The close button at its end is a
 * button beside the tab (a tab's content is presentational), over the room the tab keeps at its end
 * with a mouse, after the tab inside the pill with a finger. Every closable tab keeps that room, so
 * showing the button moves nothing. It shows on the active tab, and with a mouse on a hovered one;
 * a locked tab or a panel's last one has none, a locked one shows a lock instead.
 */
export function StripTab(props: StripTabProps) {
  const { tab, selected, current } = props;
  const closable = !tab.locked && tab.closable !== false && props.onClose !== undefined;
  const label = tab.locked ? `${tab.title}, ${props.lockedLabel}` : tab.title;
  return (
    <div
      className={cn(
        "group relative flex shrink-0 fine:items-stretch coarse:items-center",
        // Phone: the wrapper is the pill, holding the tab and its close button side by side.
        "coarse:rounded-full",
        selected && "coarse:bg-tab-pill-bg",
        props.separated &&
          "fine:before:absolute fine:before:inset-y-2 fine:before:left-0 fine:before:w-px fine:before:bg-tab-separator",
      )}
    >
      <Button
        {...(props.tabRef === undefined
          ? {}
          : { ref: (element: HTMLButtonElement | null) => props.tabRef?.(tab.id, element) })}
        variant="ghost"
        role="tab"
        tabIndex={-1}
        aria-selected={selected}
        aria-label={label}
        onClick={() => props.onActivate(tab.id)}
        onPointerDown={(event: PointerEvent) => {
          props.onPress(tab.id);
          // No autoscroll: the middle button closes the tab.
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event: MouseEvent) => {
          if (event.button !== 1 || props.onClose === undefined) return;
          event.preventDefault();
          props.onClose(tab.id);
        }}
        onContextMenu={(event: MouseEvent) => {
          if (props.onMenu === undefined) return;
          event.preventDefault();
          props.onMenu(tab.id, pointAnchor(event.clientX, event.clientY));
        }}
        className={cn(
          "max-w-(--fd-tab-max-width) min-w-(--fd-tab-min-width) gap-1.5 px-3 [-webkit-touch-callout:none]",
          // Desktop: a browser tab from a little below the strip's top to its bottom line.
          "fine:mt-1 fine:h-auto fine:justify-start fine:rounded-none fine:rounded-t-md fine:border fine:border-b-0 fine:py-[0.3rem]",
          // Phone: a pill, as tall as a control; its target stays the finger-high strip.
          "coarse:h-control coarse:rounded-full coarse:border-0 coarse:px-3",
          // Room for the close button over the tab's end (desktop) or right after it (phone).
          closable && "fine:pr-[calc(var(--fd-tab-close-size)+var(--fd-space))] coarse:pr-0",
          selected
            ? "font-semibold fine:border-tab-border fine:bg-tab-active-bg"
            : "text-muted-fg hover:text-fg",
          current && "fine:bg-tab-current-bg fine:shadow-(--fd-tab-accent-line)",
          props.dropTarget && "outline-2 outline-drop-outline outline-dashed",
        )}
      >
        {tab.icon === undefined ? (
          <TabName tab={tab} />
        ) : (
          // One line of the tab's text tall, so a tab never changes height between the icon
          // (roots overview) and a folder's name.
          <span data-testid="tab-icon" className="contents">
            <FileTypeIcon type={tab.icon} className="block size-[1lh] shrink-0" />
          </span>
        )}
        {tab.locked ? (
          <span data-testid="tab-icon" className="contents">
            <Icon name="lock" className="size-[0.85lh] shrink-0 text-muted-fg" />
          </span>
        ) : null}
      </Button>
      {closable ? (
        <IconButton
          label={props.closeLabel(tab.title)}
          variant="ghost"
          tabIndex={-1}
          onClick={() => props.onClose?.(tab.id)}
          className={cn(
            "rounded-full text-muted-fg hover:text-fg [&_svg]:size-[0.85lh]",
            // Desktop: over the room the tab keeps at its end.
            "fine:absolute fine:top-1/2 fine:right-1 fine:mt-0.5 fine:size-(--fd-tab-close-size) fine:-translate-y-1/2",
            // Phone: a finger-wide button after the tab, inside the pill, so its target and the
            // tab's never overlap.
            "coarse:h-control coarse:w-(--fd-tab-close-size)",
            !selected && "invisible fine:group-hover:visible",
          )}
        >
          <Icon name="dismiss" />
        </IconButton>
      ) : null}
    </div>
  );
}

/**
 * A tab's text: the folder's name, after the start and the middle of its path where the strip has
 * tabs of the same name ("/media/" "…/" "audio"). The middle gives way first when the tab runs out
 * of room, cut at its start, so the path's start and the name stay; both are muted and never bold.
 */
function TabName({ tab }: { readonly tab: TabStripTab }) {
  const name = tab.name ?? tab.title;
  return (
    <span className="flex min-w-0 items-baseline">
      {tab.start === undefined || tab.start === "" ? null : (
        <span className="min-w-0 truncate font-normal text-muted-fg">{tab.start}</span>
      )}
      {tab.middle === undefined || tab.middle === "" ? null : (
        // Right to left, so the ellipsis cuts its start; the text inside stays left to right.
        <span className="min-w-0 shrink-[100] truncate font-normal text-muted-fg [direction:rtl]">
          <bdi>{tab.middle}</bdi>
        </span>
      )}
      {/*
       * The active tab's name is bold; every tab keeps room for its bold name (an invisible bold
       * copy drawn by CSS, so not part of the text), so switching tabs never moves the tabs after
       * it (owner 2026-12-21).
       */}
      <span
        data-title={name}
        className="inline-flex max-w-full min-w-0 flex-col after:invisible after:h-0 after:overflow-hidden after:font-semibold after:whitespace-nowrap after:content-[attr(data-title)]"
      >
        <span className="truncate">{name}</span>
      </span>
    </span>
  );
}
