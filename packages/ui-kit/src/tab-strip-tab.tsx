import * as RovingFocus from "@radix-ui/react-roving-focus";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { EMBEDDED_HOST, EmbeddedButton } from "./embedded-button.tsx";
import { FileTypeIcon } from "./file-type-icon.tsx";
import { FOCUS_RING_INSET } from "./focus-ring.ts";
import { Icon } from "./icons.tsx";
import { type MenuAnchor, pointAnchor } from "./menu.tsx";
import { isMenuKey } from "./menu-key.ts";
import { TAB_PRESS_FEEDBACK } from "./press-feedback.ts";
import { TabInsertionMarker } from "./tab-insertion-marker.tsx";
import { stripTabMark } from "./tab-strip-geometry.ts";
import type { TabStripTab } from "./tab-strip-types.ts";

export interface StripTabProps {
  readonly tab: TabStripTab;
  /** The strip's active tab. */
  readonly selected: boolean;
  /** The id of the element showing the tab's content (the active tab's `aria-controls`). */
  readonly controls?: string;
  /** The active tab of the active panel: accent-tinted, with the accent line (desktop). */
  readonly current: boolean;
  /** A thin separator before it: it and the tab before it are both inactive (desktop). */
  readonly separated: boolean;
  /** The drop target of a drag. */
  readonly dropTarget: boolean;
  readonly lockedLabel: string;
  /** The close button's name for a tab's label, e.g. "Close dst". */
  readonly closeLabel: (tabLabel: string) => string;
  readonly onActivate: (tabId: string) => void;
  readonly onPress: (tabId: string) => void;
  readonly onMenu?: ((tabId: string, anchor?: MenuAnchor) => void) | undefined;
  readonly onClose?: ((tabId: string) => void) | undefined;
  readonly tabRef?: ((tabId: string, element: HTMLElement | null) => void) | undefined;
  /** A dragged tab would go before or after this one: the insertion marker on that side. */
  readonly insertion?: "before" | "after" | undefined;
  /** The tab being dragged (drawn faded). */
  readonly dragged?: boolean;
}

/**
 * One tab of a `TabStrip`: a browser tab with a mouse and with a finger alike (owner decisions
 * 2026-12-21 and 2026-12-22: the phone's pills became browser tabs too): rounded top corners, the
 * active one joins its path row below, in the active panel tinted with an accent line on top; its
 * frame draws it. With a finger the strip is finger-high, so the tab is a finger-high target. The close
 * button is the ui-kit `EmbeddedButton` after the tab in the frame (a tab's content is
 * presentational). A tab's width never depends on it (owner decision 2026-12-22): the frame is a
 * grid as wide as an invisible copy of the tab's bold text (`TabSizer`, within the tab's minimum
 * and maximum width), and the tab, which adds no width of its own (`contain: inline-size`), gets
 * what the button leaves; so a lone tab that becomes closable keeps its width and, with a mouse,
 * its name gets narrower (with a finger the width keeps room for the button, `TabSizer`). Showing or hiding the button on hover moves nothing either. It shows
 * on the active tab, and with a mouse on a hovered one; a locked tab or a panel's last one has
 * none, a locked one shows a lock instead.
 */
export function StripTab(props: StripTabProps) {
  const { tab, selected, current } = props;
  const closable = !tab.locked && tab.closable !== false && props.onClose !== undefined;
  const label = tab.locked ? `${tab.label}, ${props.lockedLabel}` : tab.label;
  return (
    // The tab's frame: the browser tab, holding the tab and its close button.
    <div
      {...stripTabMark(tab.id)}
      className={cn(
        "grid shrink-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-1 min-w-(--fd-tab-min-width) max-w-(--fd-tab-max-width)",
        EMBEDDED_HOST,
        props.dragged === true && "opacity-60",
        // Desktop: the frame is the browser tab, from a little below the strip's top to its bottom line.
        "fine:mt-1 fine:items-stretch fine:rounded-t-md fine:border fine:border-b-0 fine:border-transparent",
        selected ? "fine:border-tab-border fine:bg-tab-active-bg" : "fine:hover:bg-hover-bg",
        current && "fine:bg-tab-current-bg fine:shadow-(--fd-tab-accent-line)",
        props.separated &&
          "fine:before:absolute fine:before:inset-y-2 fine:before:left-0 fine:before:w-px fine:before:bg-tab-separator",
        // Phone: the frame is as tall as the strip, so the finger-high targets of the tab and its
        // close button fit in it; the same browser tab is drawn behind them, from half the gap
        // between a control and the strip below the strip's top down to its bottom line; a small
        // gap between the tabs separates them, so no separator line.
        "coarse:h-strip coarse:items-center",
        "coarse:before:absolute coarse:before:inset-x-0 coarse:before:bottom-0 coarse:before:top-[calc((var(--fd-strip-height)-var(--fd-control-height))/2)] coarse:before:-z-1 coarse:before:rounded-t-md coarse:before:border coarse:before:border-b-0 coarse:before:border-transparent",
        selected && "coarse:before:border-tab-border coarse:before:bg-tab-active-bg",
        // The phone's path row is never accent-tinted (one panel), so the shown tab keeps the path
        // row's colour to join it and shows only the accent line.
        current && "coarse:before:shadow-(--fd-tab-accent-line)",
        TAB_PRESS_FEEDBACK.frame,
      )}
    >
      <TabSizer tab={tab} canClose={!tab.locked && props.onClose !== undefined} />
      {/* A roving item of the strip: the tab stop's tab has `tabIndex` 0, the others -1. */}
      <RovingFocus.Item asChild tabStopId={tab.id} active={selected}>
        <Button
          {...(props.tabRef === undefined
            ? {}
            : { ref: (element: HTMLButtonElement | null) => props.tabRef?.(tab.id, element) })}
          variant="ghost"
          role="tab"
          aria-selected={selected}
          aria-controls={props.controls}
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
          onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
            if (props.onMenu === undefined || !isMenuKey(event)) return;
            event.preventDefault();
            // The app keymap must not also act on the key.
            event.stopPropagation();
            props.onMenu(tab.id, event.currentTarget);
          }}
          onContextMenu={(event: MouseEvent) => {
            if (props.onMenu === undefined) return;
            event.preventDefault();
            props.onMenu(tab.id, pointAnchor(event.clientX, event.clientY));
          }}
          className={cn(
            // In the grid's first column, adding no width (the sizer gives the frame its width).
            "col-start-1 row-start-1 h-auto min-w-0 gap-1.5 self-stretch rounded-none border-0 bg-transparent px-3 [contain:inline-size] hover:bg-transparent [-webkit-touch-callout:none]",
            FOCUS_RING_INSET,
            "fine:justify-start fine:py-key-pad",
            // Phone: as tall as a control in the middle of the strip; its target reaches the strip's height.
            "coarse:h-control coarse:self-center",
            // The close button follows: the name ends close to it.
            closable && "pr-0.5",
            selected ? "font-semibold" : "text-muted-fg hover:text-fg",
            props.dropTarget && "outline-2 -outline-offset-2 outline-drop-outline outline-dashed",
            TAB_PRESS_FEEDBACK.control,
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
      </RovingFocus.Item>
      {closable ? (
        // A press here is a press on the tab too: held, it opens the tab's menu or drags the tab.
        // Hidden from assistive technology: a tab list holds only tabs (axe aria-required-children,
        // m6-accessibility item 18); the tab's menu (Shift+F10) and Alt+W close it by keyboard, and
        // the button is out of the tab order.
        <span
          aria-hidden="true"
          className="col-start-2 row-start-1 flex self-stretch"
          onPointerDown={() => props.onPress(tab.id)}
        >
          <EmbeddedButton
            icon="dismiss"
            label={props.closeLabel(tab.label)}
            reveal={selected ? "always" : "hover"}
            onClick={() => props.onClose?.(tab.id)}
          />
        </span>
      ) : null}
      {props.insertion === undefined ? null : <TabInsertionMarker side={props.insertion} />}
    </div>
  );
}

/**
 * The tab's width: an invisible copy of what it shows, its text bold, across both columns of the
 * frame's grid; the tab and its close button lie over it. Hidden from assistive technology.
 */
function TabSizer({ tab, canClose }: { readonly tab: TabStripTab; readonly canClose: boolean }) {
  const text = `${tab.start ?? ""}${tab.middle ?? ""}${tab.text ?? tab.label}`;
  return (
    <span
      aria-hidden="true"
      className="invisible col-span-2 col-start-1 row-start-1 flex min-w-0 items-center gap-1.5 overflow-hidden px-3 font-semibold whitespace-nowrap"
    >
      {tab.icon === undefined ? <span>{text}</span> : <span className="block size-[1lh] shrink-0" />}
      {tab.locked ? <span className="block size-[0.85lh] shrink-0" /> : null}
      {/*
       * With a finger only the shown tab has its close button, whose target reaches far over the
       * name: there the width keeps room for it on every tab that may get one, so the name stays
       * whole and clear of the target. With a mouse the button takes its room from the name.
       */}
      {canClose ? <span className="hidden w-(--fd-embedded-size) shrink-0 coarse:block" /> : null}
    </span>
  );
}

/**
 * A tab's text: the folder's name, after the start and the middle of its path where the strip has
 * tabs of the same name ("/media/" "…/" "audio"). The middle gives way first when the tab runs out
 * of room, cut at its start, so the path's start and the name stay; both are muted and never bold.
 */
function TabName({ tab }: { readonly tab: TabStripTab }) {
  const name = tab.text ?? tab.label;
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
