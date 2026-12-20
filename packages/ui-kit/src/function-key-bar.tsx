import { Toolbar, ToolbarButton } from "./toolbar.tsx";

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
    <Toolbar label={label} className="gap-0 overflow-x-auto border-t border-border bg-statusbar-bg">
      {keys.map((key) => (
        <ToolbarButton
          key={key.commandId}
          size="bar"
          disabled={!key.enabled}
          keyShortcuts={key.key}
          onClick={() => onRun(key.commandId)}
          className="h-auto border-0 border-r border-border p-[0.3rem] coarse:h-control"
        >
          <kbd className="font-bold">{key.key}</kbd> {key.label}
        </ToolbarButton>
      ))}
    </Toolbar>
  );
}
