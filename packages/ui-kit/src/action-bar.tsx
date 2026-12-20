export interface ActionBarButton {
  /** What pressing it does (a command id or a menu); passed back to `onSelect`. */
  readonly key: string;
  readonly label: string;
  readonly enabled: boolean;
  /** The button opens a menu (`aria-haspopup`). */
  readonly menu?: boolean;
}

export interface ActionBarProps {
  readonly label: string;
  readonly buttons: readonly ActionBarButton[];
  readonly onSelect: (key: string) => void;
}

/** The bottom action bar of the single layout (brief 11.7 item 7): buttons for fingers. */
export function ActionBar({ label, buttons, onSelect }: ActionBarProps) {
  return (
    <div role="toolbar" aria-label={label} className="fd-action-bar">
      {buttons.map((button) => (
        <button
          key={button.key}
          type="button"
          tabIndex={-1}
          disabled={!button.enabled}
          aria-haspopup={button.menu === true ? "dialog" : undefined}
          onClick={() => onSelect(button.key)}
        >
          <span className="fd-label">{button.label}</span>
        </button>
      ))}
    </div>
  );
}
