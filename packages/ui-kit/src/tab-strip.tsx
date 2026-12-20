export interface TabStripTab {
  readonly id: string;
  readonly title: string;
  readonly locked: boolean;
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
}

/**
 * The tabs of a panel. Tabs are switched with the keymap (Alt+, and Alt+.) or the mouse; they never
 * take keyboard focus themselves, so focus stays in the file list.
 */
export function TabStrip(props: TabStripProps) {
  return (
    <div className="fd-tab-strip">
      <div role="tablist" aria-label={props.label}>
        {props.tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            tabIndex={-1}
            aria-selected={tab.id === props.activeTabId}
            className="fd-tab"
            aria-label={tab.locked ? `${tab.title}, ${props.lockedLabel}` : tab.title}
            onClick={() => props.onActivate(tab.id)}
          >
            {tab.locked ? <span aria-hidden="true">🔒 </span> : null}
            {tab.title}
          </button>
        ))}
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
