import { useRef } from "react";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { cn } from "./cn.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import type { MenuAnchor } from "./menu.tsx";
import { StripTab } from "./tab-strip-tab.tsx";
import type { TabStripTab } from "./tab-strip-types.ts";
import { NO_DRAG_REGION } from "./window-region.ts";

export type { TabStripTab } from "./tab-strip-types.ts";

export interface TabStripProps {
  /** Accessible name, e.g. "Left panel tabs". */
  readonly label: string;
  readonly tabs: readonly TabStripTab[];
  readonly activeTabId: string;
  /**
   * The strip belongs to the active panel (always, for the phone's one strip): its active tab is
   * accent-tinted and, on a desktop, carries the accent line.
   */
  readonly panelActive: boolean;
  /** Appended to the name of a locked tab ("locked"). */
  readonly lockedLabel: string;
  readonly newTabLabel: string;
  /** The close button's name for a tab title, e.g. "Close dst". */
  readonly closeLabel: (title: string) => string;
  readonly onActivate: (tabId: string) => void;
  readonly onNewTab: () => void;
  /**
   * A pointer went down in the strip: on tab `tabId`, or elsewhere (`null`: the "+" button, empty
   * strip space). The tab a long-press opens the menu of; `null` means none.
   */
  readonly onTabPress?: (tabId: string | null) => void;
  /** Right-click on a tab: its menu, at the pointer (`anchor`). */
  readonly onTabMenu?: (tabId: string, anchor?: MenuAnchor) => void;
  /**
   * Close a tab: its close button, or a middle click (the app decides whether it may). Without
   * it the tabs have no close button.
   */
  readonly onTabClose?: (tabId: string) => void;
  /** Receives each tab's element (drop targets of a drag). */
  readonly tabRef?: (tabId: string, element: HTMLElement | null) => void;
  /** The tab a dragged selection is over (drawn as the drop target). */
  readonly dropTabId?: string | null;
}

/**
 * The tabs of a panel, drawn in the header (owner decision 2026-12-21; the header gives the
 * background and the line under it): browser tabs with a mouse, pills with a finger (`StripTab`).
 * Tabs are switched with the keymap (Alt+, and Alt+.) or the pointer; they never take keyboard
 * focus themselves, so focus stays in the file list.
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
        {props.tabs.map((tab, index) => {
          const selected = tab.id === props.activeTabId;
          const previous = props.tabs[index - 1];
          return [
            tab.separatorBefore === true ? (
              <span
                key={`${tab.id}-separator`}
                className="mx-1 h-5 w-0.75 shrink-0 self-center bg-border"
                aria-hidden="true"
              />
            ) : null,
            <StripTab
              key={tab.id}
              tab={tab}
              selected={selected}
              current={selected && props.panelActive}
              separated={
                previous !== undefined &&
                !selected &&
                previous.id !== props.activeTabId &&
                tab.separatorBefore !== true
              }
              dropTarget={props.dropTabId === tab.id}
              lockedLabel={props.lockedLabel}
              closeLabel={props.closeLabel}
              onActivate={props.onActivate}
              onPress={(tabId) => {
                pressedTab.current = tabId;
              }}
              onMenu={props.onTabMenu}
              onClose={props.onTabClose}
              tabRef={props.tabRef}
            />,
          ];
        })}
      </div>
      <IconButton
        label={props.newTabLabel}
        variant="ghost"
        tabIndex={-1}
        onClick={props.onNewTab}
        className="shrink-0 fine:mt-1 fine:h-auto fine:w-auto fine:rounded-none fine:rounded-t-md fine:border-0 fine:px-3 fine:py-[0.3rem] [-webkit-touch-callout:none]"
      >
        <Icon name="add" />
      </IconButton>
    </div>
  );
}
