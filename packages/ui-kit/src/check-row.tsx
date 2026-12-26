import { type ReactNode, useId } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

export interface CheckRowProps {
  /** The accessible name of the checkbox; it contains `text`. */
  readonly label: string;
  /** What names the row for the eye. */
  readonly text: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** The rest in short, cut off where the row ends (on coarse input after two lines). */
  readonly summary?: ReactNode;
  /** `Tag`s at the end that are never cut off. */
  readonly marks?: ReactNode;
  /** The id of an element that says more, read before `summary` and `marks`. */
  readonly describedBy?: string | undefined;
  /** Opened in place, below. */
  readonly details: {
    /** The accessible name of the button that opens them. */
    readonly label: string;
    readonly open: boolean;
    readonly onToggle: () => void;
    readonly content: ReactNode;
  };
}

/**
 * A checkbox as one line of a long list to look through: a name, what is to know in short, marks, and an arrow that
 * opens the rest below. The names take the same width in every row, so what follows stands in a column; on coarse
 * input it stands below the name. An opened row shows its whole name.
 */
export function CheckRow({ label, text, checked, onCheckedChange, disabled, ...row }: CheckRowProps) {
  const id = useId();
  const { summary, marks, describedBy, details } = row;
  const facts = [
    describedBy,
    summary === undefined ? undefined : `${id}-summary`,
    marks === undefined ? undefined : `${id}-marks`,
  ].filter((part) => part !== undefined);
  return (
    <div className="rounded-sm hover:bg-hover-bg">
      {/* The finger-sized target of the arrow stays inside the row. */}
      <div className="flex min-w-0 items-center gap-2 coarse:pr-1.5">
        <label className="flex min-h-control min-w-0 flex-1 items-center gap-2 coarse:min-h-hit">
          <input
            type="checkbox"
            aria-label={label}
            {...(facts.length === 0 ? {} : { "aria-describedby": facts.join(" ") })}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onCheckedChange(event.target.checked)}
            className="size-4 shrink-0 accent-accent coarse:size-5"
          />
          <span className="flex min-w-0 flex-1 gap-x-3 coarse:flex-col fine:items-baseline">
            <span className={cn("fine:w-2/5 fine:shrink-0", details.open ? "wrap-anywhere" : "truncate")}>
              {text}
            </span>
            {summary === undefined ? null : (
              <span
                id={`${id}-summary`}
                className="min-w-0 text-sm text-muted-fg fine:flex-1 fine:truncate coarse:line-clamp-2 coarse:wrap-anywhere"
              >
                {summary}
              </span>
            )}
          </span>
        </label>
        {marks === undefined ? null : (
          <span id={`${id}-marks`} className="flex shrink-0 gap-1 coarse:flex-col coarse:items-end">
            {marks}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={details.label}
          aria-expanded={details.open}
          className="text-muted-fg"
          onClick={details.onToggle}
        >
          <Icon name="goIn" className={cn(details.open && "rotate-90")} />
        </Button>
      </div>
      {details.open ? <div className="pl-6 coarse:pl-7">{details.content}</div> : null}
    </div>
  );
}
