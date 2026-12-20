export interface FunctionKey {
  readonly key: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly commandId: string;
}

export interface FunctionKeyBarProps {
  readonly label: string;
  readonly keys: readonly FunctionKey[];
  readonly onRun: (commandId: string) => void;
}

/** The clickable function-key bar at the bottom of the desktop layout (brief 11.4). */
export function FunctionKeyBar({ label, keys, onRun }: FunctionKeyBarProps) {
  return (
    <div role="toolbar" aria-label={label} className="fd-function-keys">
      {keys.map((key) => (
        <button
          key={key.commandId}
          type="button"
          tabIndex={-1}
          disabled={!key.enabled}
          aria-keyshortcuts={key.key}
          onClick={() => onRun(key.commandId)}
        >
          <kbd>{key.key}</kbd> {key.label}
        </button>
      ))}
    </div>
  );
}
