import * as RovingFocus from "@radix-ui/react-roving-focus";
import { type FocusEvent, useEffect, useRef, useState } from "react";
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
  /** The close button's name for a tab's label, e.g. "Close dst". */
  readonly closeLabel: (tabLabel: string) => string;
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
  /**
   * The id of the element that shows the active tab's content (its panel), named by the active
   * tab's `aria-controls`. Absent where no one element shows it.
   */
  readonly controls?: string;
  /** Receives each tab's element (drop targets of a drag). */
  readonly tabRef?: (tabId: string, element: HTMLElement | null) => void;
  /** The tab a dragged selection is over (drawn as the drop target). */
  readonly dropTabId?: string | null;
}

/**
 * The roving tab stop of the strip (WAI-ARIA tabs, audit 2026-12-21): the active tab while focus
 * is outside the strip; inside it, the tab focus moved to, so Tab leaves the strip from there.
 * When focus leaves the strip, or another tab becomes active (a key of the keymap, a click), the
 * stop returns to the active tab.
 */
function useTabStop(activeTabId: string) {
  const [stop, setStop] = useState(activeTabId);
  useEffect(() => setStop(activeTabId), [activeTabId]);
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setStop(activeTabId);
  };
  return { stop, setStop, onBlur };
}

/**
 * The tabs of a panel, drawn in the header (owner decision 2026-12-21; the header gives the
 * background and the line under it): browser tabs with a mouse and a finger alike (`StripTab`).
 * Tabs are switched with the keymap (Alt+, and Alt+.) or the pointer, and the strip is a WAI-ARIA
 * tab list (audit 2026-12-21): one tab stop, the active tab; Left and Right (Home and End) move
 * focus between the tabs, Enter or Space activates the focused one, Tab goes on to what follows.
 */
export function TabStrip(props: TabStripProps) {
  // The tab a pointer went down on, until the press reaches the strip itself (it bubbles there).
  const pressedTab = useRef<string | null>(null);
  const tabStop = useTabStop(props.activeTabId);
  return (
    // The tab list is the strip's scroll area itself, so it never reaches past the window however
    // many or wide its tabs are; its tabs and the New tab button scroll inside it. It is no tab
    // stop itself (`tabIndex` unset): the roving stop is a tab.
    <RovingFocus.Root
      asChild
      orientation="horizontal"
      loop
      currentTabStopId={tabStop.stop}
      onCurrentTabStopIdChange={(id) => tabStop.setStop(id ?? props.activeTabId)}
      tabIndex={undefined}
    >
      <div
        role="tablist"
        aria-label={props.label}
        aria-orientation="horizontal"
        onBlur={tabStop.onBlur}
        className={cn(
          "flex min-w-0 items-center self-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none] fine:items-stretch",
          // With a finger the strip is finger-high, so a tab and its close button are finger-sized targets.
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
              {...(selected && props.controls !== undefined ? { controls: props.controls } : {})}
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
        <IconButton
          label={props.newTabLabel}
          variant="ghost"
          tabIndex={-1}
          onClick={props.onNewTab}
          className="shrink-0 fine:mt-1 fine:h-auto fine:w-auto fine:rounded-none fine:rounded-t-md fine:border-0 fine:px-3 fine:py-key-pad [-webkit-touch-callout:none]"
        >
          <Icon name="add" />
        </IconButton>
      </div>
    </RovingFocus.Root>
  );
}
