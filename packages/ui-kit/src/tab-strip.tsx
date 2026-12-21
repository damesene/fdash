import { type MouseEvent, type PointerEvent, useRef } from "react";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { type FileIconType, FileTypeIcon } from "./file-type-icon.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { type MenuAnchor, pointAnchor } from "./menu.tsx";
import { NO_DRAG_REGION } from "./window-region.ts";

export interface TabStripTab {
  readonly id: string;
  readonly title: string;
  readonly locked: boolean;
  /**
   * An icon shown instead of the title (which stays the tab's accessible name), e.g. the roots
   * overview's drive (owner decision 2026-12-20: its `/` read like the path).
   */
  readonly icon?: FileIconType;
  /** Draws a separator before this tab (the single layout: where the second panel's tabs start). */
  readonly separatorBefore?: boolean;
}

export interface TabStripProps {
  /** Accessible name, e.g. "Left panel tabs". */
  readonly label: string;
  readonly tabs: readonly TabStripTab[];
  readonly activeTabId: string;
  /** Appended to the name of a locked tab ("locked"). */
  readonly lockedLabel: string;
  readonly newTabLabel: string;
  readonly onActivate: (tabId: string) => void;
  readonly onNewTab: () => void;
  /**
   * A pointer went down in the strip: on tab `tabId`, or elsewhere (`null`: the "+" button, empty
   * strip space). The tab a long-press opens the menu of; `null` means none.
   */
  readonly onTabPress?: (tabId: string | null) => void;
  /** Right-click on a tab: its menu, at the pointer (`anchor`). */
  readonly onTabMenu?: (tabId: string, anchor?: MenuAnchor) => void;
  /** Middle click on a tab: close it (the app decides whether it may). */
  readonly onTabClose?: (tabId: string) => void;
  /** Receives each tab's element (drop targets of a drag). */
  readonly tabRef?: (tabId: string, element: HTMLElement | null) => void;
  /** The tab a dragged selection is over (drawn as the drop target). */
  readonly dropTabId?: string | null;
}

/**
 * The tabs of a panel, drawn in the header (owner decision 2026-12-21; the header gives the
 * background and the line under it). Tabs are switched with the keymap (Alt+, and Alt+.) or the
 * mouse; they never take keyboard focus themselves, so focus stays in the file list.
 */
export function TabStrip(props: TabStripProps) {
  // The tab a pointer went down on, until the press reaches the strip itself (it bubbles there).
  const pressedTab = useRef<string | null>(null);
  return (
    <div
      data-testid="tab-strip-scroller"
      className={cn(
        "flex min-w-0 items-center self-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none] fine:items-stretch",
        "coarse:h-strip coarse:gap-(--fd-control-gap) coarse:px-1",
        // It sits in the header, the window's title bar (`TitleBar`): it scrolls, so no drag region.
        NO_DRAG_REGION,
      )}
      onPointerDown={() => {
        props.onTabPress?.(pressedTab.current);
        pressedTab.current = null;
      }}
      // The browser's context menu never opens over the tab strip (owner decision 2026-12-20).
      {...NO_BROWSER_MENU}
    >
      <div
        role="tablist"
        aria-label={props.label}
        className="flex shrink-0 items-center fine:items-stretch coarse:gap-(--fd-control-gap)"
      >
        {props.tabs.map((tab) => {
          const selected = tab.id === props.activeTabId;
          return [
            tab.separatorBefore === true ? (
              <span
                key={`${tab.id}-separator`}
                className="mx-1 h-5 w-0.75 shrink-0 bg-border"
                aria-hidden="true"
              />
            ) : null,
            <Button
              key={tab.id}
              {...(props.tabRef === undefined
                ? {}
                : { ref: (element: HTMLButtonElement | null) => props.tabRef?.(tab.id, element) })}
              variant="ghost"
              role="tab"
              tabIndex={-1}
              aria-selected={selected}
              aria-label={tab.locked ? `${tab.title}, ${props.lockedLabel}` : tab.title}
              onClick={() => props.onActivate(tab.id)}
              onPointerDown={(event: PointerEvent) => {
                pressedTab.current = tab.id;
                // No autoscroll: the middle button closes the tab.
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event: MouseEvent) => {
                if (event.button !== 1 || props.onTabClose === undefined) return;
                event.preventDefault();
                props.onTabClose(tab.id);
              }}
              onContextMenu={(event: MouseEvent) => {
                if (props.onTabMenu === undefined) return;
                event.preventDefault();
                props.onTabMenu(tab.id, pointAnchor(event.clientX, event.clientY));
              }}
              className={cn(
                "max-w-56 min-w-0 rounded-none border-0 border-r border-border px-3 py-[0.3rem] [-webkit-touch-callout:none]",
                // On touch a tab is at least a finger wide, also when it shows only an icon.
                "fine:h-auto coarse:max-w-44 coarse:min-w-(--fd-hit-area) coarse:border-r-0 coarse:px-2",
                // The phone's underline is drawn, not a border, so the hit area stays centred.
                selected &&
                  "font-semibold fine:bg-tab-active-bg coarse:text-accent coarse:before:absolute coarse:before:inset-x-0 coarse:before:bottom-0 coarse:before:h-0.5 coarse:before:bg-accent",
                props.dropTabId === tab.id && "outline-2 outline-drop-outline outline-dashed",
              )}
            >
              <span className="block min-w-0 truncate">
                {tab.locked ? <span aria-hidden="true">🔒 </span> : null}
                {tab.icon === undefined ? (
                  // The active tab's title is bold; every tab keeps room for its bold title (an
                  // invisible bold copy drawn by CSS, so not part of the text), so switching tabs
                  // never moves the tabs after it (owner 2026-12-21).
                  <span
                    data-title={tab.title}
                    className="inline-flex max-w-full flex-col align-bottom after:invisible after:h-0 after:overflow-hidden after:font-semibold after:whitespace-nowrap after:content-[attr(data-title)]"
                  >
                    <span className="truncate">{tab.title}</span>
                  </span>
                ) : (
                  // One line of the tab's text tall, so a tab never changes height between the
                  // icon (roots overview) and a folder's name.
                  <FileTypeIcon type={tab.icon} className="block size-[1lh]" />
                )}
              </span>
            </Button>,
          ];
        })}
      </div>
      <IconButton
        label={props.newTabLabel}
        variant="ghost"
        tabIndex={-1}
        onClick={props.onNewTab}
        className="shrink-0 fine:h-auto fine:w-auto fine:rounded-none fine:border-0 fine:px-3 fine:py-[0.3rem] [-webkit-touch-callout:none]"
      >
        <Icon name="add" />
      </IconButton>
    </div>
  );
}
