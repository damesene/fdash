import type { IconSource } from "./glyph.tsx";
import { LeadingIcon } from "./leading-icon.tsx";
import { Toolbar, ToolbarButton } from "./toolbar.tsx";

export interface FunctionKey {
  readonly key: string;
  readonly label: string;
  /** The command's icon, drawn between the key and the label. */
  readonly icon?: IconSource;
  readonly enabled: boolean;
  /** The key's id (the command it runs), passed back to `onSelect`. */
  readonly id: string;
}

export interface FunctionKeyBarProps {
  readonly label: string;
  readonly keys: readonly FunctionKey[];
  readonly onSelect: (id: string) => void;
}

/**
 * The clickable function-key bar at the bottom of the desktop layout (brief 11.4): each button
 * shows its key, the command's icon and its label ("F5 [icon] Copy").
 */
export function FunctionKeyBar({ label, keys, onSelect }: FunctionKeyBarProps) {
  return (
    <Toolbar label={label} className="gap-0 overflow-x-auto border-t border-border bg-statusbar-bg">
      {keys.map((key) => (
        <ToolbarButton
          key={key.id}
          size="bar"
          disabled={!key.enabled}
          keyShortcuts={key.key}
          onClick={() => onSelect(key.id)}
          className="h-auto border-0 border-r border-border p-[0.3rem] coarse:h-control"
        >
          {/* The space keeps the key and the label apart in the text and the accessible name. */}
          <kbd className="font-bold">{key.key}</kbd>{" "}
          {key.icon === undefined ? null : <LeadingIcon name={key.icon} />}
          {key.label}
        </ToolbarButton>
      ))}
    </Toolbar>
  );
}
