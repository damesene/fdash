import { Button } from "./button.tsx";
import { Icon } from "./icons.tsx";
import { ProgressRing } from "./progress-ring.tsx";

export interface JobsIndicatorProps {
  /** The accessible name, e.g. "Jobs, 2 running, 40 %"; also its tooltip. */
  readonly label: string;
  /** The text shown, e.g. "2" or "Jobs". */
  readonly text: string;
  /** Whether jobs run: a progress ring instead of the jobs icon. */
  readonly running: boolean;
  /** Done fraction of the running jobs together; absent while unknown. */
  readonly fraction?: number;
  /** Whether the panel it toggles is open, and that panel's id. */
  readonly expanded: boolean;
  readonly controls?: string;
  readonly onClick: () => void;
}

/** The jobs indicator in the bottom-right corner: how many jobs run and how far they are together. */
export function JobsIndicator(props: JobsIndicatorProps) {
  return (
    <Button
      variant="ghost"
      aria-label={props.label}
      title={props.label}
      aria-expanded={props.expanded}
      aria-controls={props.expanded ? props.controls : undefined}
      onClick={props.onClick}
      className="h-auto gap-1.5 rounded-none border-0 border-l border-border px-3 [&_svg]:size-(--fd-icon-size)"
    >
      {props.running ? (
        <ProgressRing {...(props.fraction === undefined ? {} : { fraction: props.fraction })} />
      ) : (
        <Icon name="jobs" />
      )}
      <span aria-hidden="true">{props.text}</span>
    </Button>
  );
}
