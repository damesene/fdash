import { type MouseEvent, useRef } from "react";

export interface TabStripTab {
  readonly id: string;
  readonly title: string;
  readonly locked: boolean;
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
  /** Right-click on a tab: its menu. */
  readonly onTabMenu?: (tabId: string) => void;
  /** Receives each tab's element (drop targets of a drag). */
  readonly tabRef?: (tabId: string, element: HTMLElement | null) => void;
  /** The tab a dragged selection is over (drawn as the drop target). */
  readonly dropTabId?: string | null;
}

/**
 * The tabs of a panel. Tabs are switched with the keymap (Alt+, and Alt+.) or the mouse; they never
 * take keyboard focus themselves, so focus stays in the file list.
 */
export function TabStrip(props: TabStripProps) {
  // The tab a pointer went down on, until the press reaches the strip itself (it bubbles there).
  const pressedTab = useRef<string | null>(null);
  return (
    <div
      className="fd-tab-strip"
      onPointerDown={() => {
        props.onTabPress?.(pressedTab.current);
        pressedTab.current = null;
      }}
    >
      <div role="tablist" aria-label={props.label}>
        {props.tabs.map((tab) => [
          tab.separatorBefore === true ? (
            <span key={`${tab.id}-separator`} className="fd-tab-separator" aria-hidden="true" />
          ) : null,
          <button
            key={tab.id}
            ref={props.tabRef === undefined ? undefined : (element) => props.tabRef?.(tab.id, element)}
            type="button"
            role="tab"
            tabIndex={-1}
            aria-selected={tab.id === props.activeTabId}
            className={`fd-tab${props.dropTabId === tab.id ? " fd-tab-drop" : ""}`}
            aria-label={tab.locked ? `${tab.title}, ${props.lockedLabel}` : tab.title}
            onClick={() => props.onActivate(tab.id)}
            onPointerDown={() => {
              pressedTab.current = tab.id;
            }}
            onContextMenu={(event: MouseEvent) => {
              if (props.onTabMenu === undefined) return;
              event.preventDefault();
              props.onTabMenu(tab.id);
            }}
          >
            <span className="fd-label">
              {tab.locked ? <span aria-hidden="true">🔒 </span> : null}
              {tab.title}
            </span>
          </button>,
        ])}
      </div>
      <button
        type="button"
        tabIndex={-1}
        className="fd-tab-new"
        aria-label={props.newTabLabel}
        onClick={props.onNewTab}
      >
        +
      </button>
    </div>
  );
}
