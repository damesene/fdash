import type { ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";

export interface JobItem {
  readonly id: string;
  readonly label: string;
  /** Translated state, e.g. "Running" or "Failed: disk full". */
  readonly status: string;
  /** Done fraction from 0 to 1; absent while unknown (an indeterminate bar). */
  readonly fraction?: number;
  /** Shown only while the job is active. */
  readonly showProgress: boolean;
  /** Translated detail, e.g. the item being copied. */
  readonly detail?: string;
  /** `label` is the button text; `name`, when given, its accessible name naming the job too. */
  readonly actions: readonly { readonly id: string; readonly label: string; readonly name?: string }[];
}

export interface JobsDrawerProps {
  /** Element id, for the toggle's `aria-controls`. */
  readonly id?: string;
  readonly title: string;
  readonly emptyText: string;
  /** Accessible name of each progress bar: receives the job's label. */
  readonly progressLabel: (label: string) => string;
  readonly items: readonly JobItem[];
  readonly onAction: (jobId: string, actionId: string) => void;
  /** Shown at the end of the heading row (the corner panel's pin). */
  readonly headerAction?: ReactNode;
  /** Whether the heading shows; a sheet around the list names it already. */
  readonly showHeading?: boolean;
  readonly className?: string;
}

/** The jobs list (brief 11.8): every job of the user with its state, progress and actions. */
export function JobsDrawer({
  id,
  title,
  emptyText,
  progressLabel,
  items,
  onAction,
  headerAction,
  showHeading = true,
  className,
}: JobsDrawerProps) {
  return (
    <section id={id} aria-label={title} className={cn("overflow-auto px-4 py-2 wrap-anywhere", className)}>
      {showHeading ? (
        <div className="mb-2 flex items-center gap-2">
          <h2 className="m-0 flex-1 text-base font-semibold">{title}</h2>
          {headerAction}
        </div>
      ) : null}
      {items.length === 0 ? (
        <p className="m-0">{emptyText}</p>
      ) : (
        <ul className="m-0 grid list-none gap-[0.4rem] p-0">
          {items.map((item) => (
            <li
              key={item.id}
              aria-label={item.label}
              className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3"
            >
              <span>{item.label}</span>
              <span>{item.status}</span>
              {item.showProgress ? (
                <progress
                  aria-label={progressLabel(item.label)}
                  max={1}
                  {...(item.fraction === undefined ? {} : { value: item.fraction })}
                />
              ) : null}
              {item.detail === undefined ? null : (
                <span className="col-[1/-2] text-sm opacity-80">{item.detail}</span>
              )}
              <span className="col-end-[-1] flex justify-end gap-(--fd-control-gap)">
                {item.actions.map((action) => (
                  <Button
                    key={action.id}
                    aria-label={action.name}
                    onClick={() => onAction(item.id, action.id)}
                  >
                    {action.label}
                  </Button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
