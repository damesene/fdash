import { Button } from "./button.tsx";
import { type CountBadge, CountBadges } from "./count-badges.tsx";
import { Icon } from "./icons.tsx";

export interface JobsButtonProps {
  /** The word shown ("All jobs", "Jobs"). */
  readonly text: string;
  /** Its accessible name with its counts ("All jobs (1 running, 1 failed)"). */
  readonly label: string;
  readonly badges: readonly CountBadge[];
  /** Whether the jobs list it opens is shown, and that list's id. */
  readonly expanded: boolean;
  readonly controls?: string;
  readonly onClick: () => void;
}

/**
 * The jobs button at the end of the status line (owner decision 2026-12-21), always there: an
 * icon, its word and the pending and failed counts. As low as the line and wide with its text, so
 * a finger hits it without it reaching past the line.
 */
export function JobsButton({ text, label, badges, expanded, controls, onClick }: JobsButtonProps) {
  return (
    <Button
      variant="ghost"
      size="line"
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={onClick}
      className="shrink-0 gap-1"
    >
      <Icon name="jobs" />
      <span>{text}</span>
      <CountBadges badges={badges} placement="inline" />
    </Button>
  );
}
