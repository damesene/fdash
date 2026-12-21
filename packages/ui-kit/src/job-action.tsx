import { Button, type ButtonSize } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon, type IconName } from "./icons.tsx";

/** A button of a job's card or row in the jobs list (Cancel, Resume, a draft's Start or X). */
export interface JobAction {
  readonly id: string;
  /** The button text, or the tooltip of an icon button. */
  readonly label: string;
  /** The accessible name when it differs from `label` (it names the job too). */
  readonly name?: string;
  /** The job's main action (a not-started job's Start), drawn in the primary colour. */
  readonly primary?: boolean;
  /**
   * Draws an icon button instead of text (a not-started job's Start, a draft's X), named by `name`
   * or `label`, which is also its tooltip.
   */
  readonly icon?: IconName;
  /** Shown but not usable now (with a reason the job's state gives). */
  readonly disabled?: boolean;
}

/** One job action as a button; `size` follows the card or row it sits in. */
export function JobActionButton({
  action,
  size,
  onClick,
}: {
  readonly action: JobAction;
  readonly size?: ButtonSize;
  readonly onClick: () => void;
}) {
  if (action.icon !== undefined) {
    return (
      <IconButton
        label={action.name ?? action.label}
        variant={action.primary === true ? "primary" : "ghost"}
        disabled={action.disabled === true}
        onClick={onClick}
      >
        <Icon name={action.icon} />
      </IconButton>
    );
  }
  return (
    <Button
      {...(size === undefined ? {} : { size })}
      variant={action.primary === true ? "primary" : "default"}
      aria-label={action.name}
      disabled={action.disabled === true}
      onClick={onClick}
    >
      {action.label}
    </Button>
  );
}
