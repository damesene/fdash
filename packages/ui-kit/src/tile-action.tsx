import { Button, type ButtonSize } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon, type IconName } from "./icons.tsx";

/**
 * One action of a tile or card that shows a job (a jobs bar chip, a jobs list row, a corner card):
 * the one action model of the jobs UI (audit 2026-12-21). ui-kit knows no commands: `id` is handed
 * back to the owner's `onAction`, which maps it to whatever it runs.
 */
export interface TileAction {
  /** The action's id, handed back to `onAction`. */
  readonly id: string;
  /** The accessible name and tooltip; it names the job too ("Start Copy · 3 items here"). */
  readonly label: string;
  /** The visible text of a text button ("Report"); absent on a glyph. */
  readonly text?: string;
  /** Draws a glyph instead of text. */
  readonly icon?: IconName;
  /**
   * `primary`: the job's main action, filled in the accent colour (Start); `accent`: an accent
   * glyph (Answer); `danger`: a danger glyph (Retry). Absent: the plain look.
   */
  readonly tone?: "primary" | "accent" | "danger";
  /** Shown but not usable now; a press does nothing. */
  readonly disabled?: boolean;
}

/** One tile action as a standalone button (a row's or card's text buttons); `size` follows its host. */
export function TileActionButton({
  action,
  size,
  onClick,
  tabIndex,
}: {
  readonly action: TileAction;
  readonly size?: ButtonSize;
  readonly onClick: () => void;
  /** -1 keeps it out of the tab order (a jobs list row without the list's roving stop). */
  readonly tabIndex?: number;
}) {
  const tab = tabIndex === undefined ? {} : { tabIndex };
  const variant = action.tone === "primary" ? "primary" : undefined;
  if (action.icon !== undefined || action.text === undefined) {
    return (
      <IconButton
        label={action.label}
        variant={variant ?? "ghost"}
        disabled={action.disabled === true}
        onClick={onClick}
        {...tab}
      >
        <Icon name={action.icon ?? "discard"} />
      </IconButton>
    );
  }
  return (
    <Button
      {...(size === undefined ? {} : { size })}
      variant={variant ?? "default"}
      aria-label={action.label === action.text ? undefined : action.label}
      disabled={action.disabled === true}
      onClick={onClick}
      {...tab}
    >
      {action.text}
    </Button>
  );
}
