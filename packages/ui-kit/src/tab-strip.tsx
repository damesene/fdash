import * as RovingFocus from "@radix-ui/react-roving-focus";
import { type FocusEvent, useEffect, useRef, useState } from "react";
import { AllTabsButton } from "./all-tabs-button.tsx";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { BUTTON_ROW_MARK } from "./button-rows.ts";
import { cn } from "./cn.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import type { MenuAnchor, MenuItem } from "./menu.tsx";
import { STRIP_SEPARATOR_MARK } from "./tab-strip-geometry.ts";
import { useStripScroll } from "./tab-strip-scroll.ts";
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
  /** Where a dragged tab would go: the insertion marker before or after a tab. */
  readonly insertion?: { readonly tabId: string; readonly side: "before" | "after" } | null;
  /** The tab being dragged (drawn faded). */
  readonly draggedTabId?: string | null;
  /** Something is dragged: a pointer resting near an end of the strip scrolls it. */
  readonly edgeScroll?: boolean;
  /**
   * The "All tabs" button at the strip's end, shown while tabs do not all fit: its name (also the
   * menu's) and the menu's items (ids are tab ids; choosing one activates it, `onActivate`).
   */
  readonly allTabs?: { readonly label: string; readonly items: readonly MenuItem[] };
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
 *
 * More tabs than fit (owner decision 2026-12-22): the strip scrolls sideways (a vertical mouse
 * wheel too), keeps the active tab in view (the last one with the New tab button), fades an end that hides tabs, and offers "All tabs" at
 * its end; while something is dragged it scrolls near its ends (`useStripScroll`).
 */
export function TabStrip(props: TabStripProps) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const tabsKey = props.tabs.map((tab) => tab.id).join(" ");
  const hidden = useStripScroll(list, props.activeTabId, tabsKey, props.edgeScroll === true);
  const fade = "pointer-events-none absolute inset-y-0 w-(--fd-tab-fade-width) from-tabs-bg to-transparent";
  // Clipped sideways: the All tabs button's finger-sized target must not reach past the strip
  // (at a phone's edge it would widen the page).
  return (
    <div {...BUTTON_ROW_MARK} className={cn("flex min-w-0 self-stretch overflow-x-clip", NO_DRAG_REGION)}>
      <div className="relative flex min-w-0">
        <StripList {...props} listRef={setList} />
        {hidden.start ? (
          <span
            aria-hidden="true"
            data-testid="tab-strip-hidden-start"
            className={cn(fade, "left-0 bg-linear-to-r")}
          />
        ) : null}
        {hidden.end ? (
          <span
            aria-hidden="true"
            data-testid="tab-strip-hidden-end"
            className={cn(fade, "right-0 bg-linear-to-l")}
          />
        ) : null}
      </div>
      {hidden.overflow && props.allTabs !== undefined ? (
        <AllTabsButton label={props.allTabs.label} items={props.allTabs.items} onSelect={props.onActivate} />
      ) : null}
    </div>
  );
}

/** The tab list itself: the strip's scroll area. */
function StripList(props: TabStripProps & { readonly listRef: (element: HTMLElement | null) => void }) {
  // The tab a pointer went down on, until the press reaches the strip itself (it bubbles there).
  const pressedTab = useRef<string | null>(null);
  const tabStop = useTabStop(props.activeTabId);
  return (
    // The strip's scroll area, so it never reaches past the window however many or wide its tabs
    // are: it holds the tab list and, after it, the New tab button, which is no tab and so not in
    // the tab list (m6-accessibility item 13).
    <div
      ref={props.listRef}
      data-testid="tab-strip-scroller"
      className={cn(
        "flex min-w-0 items-center self-stretch overflow-x-auto overflow-y-hidden select-none [scrollbar-width:none] fine:items-stretch",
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
      {/* The tab list is no tab stop itself (`tabIndex` unset): the roving stop is a tab. */}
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
          className="flex shrink-0 items-center self-stretch fine:items-stretch coarse:gap-(--fd-control-gap)"
        >
          {props.tabs.map((tab, index) => {
            const selected = tab.id === props.activeTabId;
            const previous = props.tabs[index - 1];
            return [
              tab.separatorBefore === true ? (
                <span
                  key={`${tab.id}-separator`}
                  {...STRIP_SEPARATOR_MARK}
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
                insertion={props.insertion?.tabId === tab.id ? props.insertion.side : undefined}
                dragged={props.draggedTabId === tab.id}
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
      </RovingFocus.Root>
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
  );
}
