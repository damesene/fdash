import { cn } from "./cn.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";

export interface KeycapProps {
  /** The chord as written (`Ctrl+Shift+C`). */
  readonly chord: string;
  /** Offers removing the chord: the remove button's accessible name, and what it does. */
  readonly remove?: { readonly label: string; readonly onRemove: () => void };
  readonly className?: string;
}

/** A key chord drawn as a keycap, optionally with a button removing it (the shortcuts page). */
export function Keycap({ chord, remove, className }: KeycapProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-sm border border-border border-b-2 bg-hover-bg pl-1.5",
        remove === undefined && "pr-1.5",
        className,
      )}
    >
      <kbd className="font-mono text-sm whitespace-nowrap">{chord}</kbd>
      {remove === undefined ? null : (
        <IconButton
          label={remove.label}
          variant="ghost"
          className="size-[calc(var(--fd-control-height)*0.7)] min-w-0 [&_svg]:size-3.5"
          onClick={remove.onRemove}
        >
          <Icon name="remove" />
        </IconButton>
      )}
    </span>
  );
}
