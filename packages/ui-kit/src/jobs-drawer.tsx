import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "./cn.ts";
import { type JobAction, JobActionButton } from "./job-action.tsx";
import { ProgressBar } from "./progress-bar.tsx";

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
  /** Its buttons, in order; a name, when given, names the job too. */
  readonly actions: readonly JobAction[];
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
  /** The job shown in view and marked current (a jobs bar chip's details). */
  readonly focusId?: string;
}

/**
 * The jobs list (brief 11.8): every job of the user with its state, progress and actions; the
 * clipboard drafts waiting to be pasted come first (owner decision 2026-12-20).
 */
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
  focusId,
}: JobsDrawerProps) {
  const listRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusId === undefined) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-job-id]") ?? [];
    const row = [...rows].find((candidate) => candidate.dataset.jobId === focusId);
    // jsdom has no scrollIntoView.
    row?.scrollIntoView?.({ block: "nearest" });
  }, [focusId]);
  return (
    <section
      ref={listRef}
      id={id}
      aria-label={title}
      className={cn("overflow-auto px-4 py-2 wrap-anywhere", className)}
    >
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
            // The name and its buttons share the first row; the state and the progress bar wrap
            // below, so a long name or a narrow phone never makes the list scroll sideways (owner
            // feedback 2026-12-21).
            <li
              key={item.id}
              aria-label={item.label}
              data-job-id={item.id}
              aria-current={item.id === focusId ? "true" : undefined}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-sm aria-current:bg-hover-bg"
            >
              <span className="min-w-0">{item.label}</span>
              {/* On touch the buttons' hit areas reach past them; the end padding keeps them inside. */}
              <span className="flex items-center justify-end gap-(--fd-control-gap) coarse:pr-[calc((var(--fd-hit-area)-var(--fd-control-height))/2)]">
                {item.actions.map((action) => (
                  <JobActionButton
                    key={action.id}
                    action={action}
                    onClick={() => onAction(item.id, action.id)}
                  />
                ))}
              </span>
              <span className="col-span-full flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0">{item.status}</span>
                {item.showProgress ? (
                  <ProgressBar
                    label={progressLabel(item.label)}
                    {...(item.fraction === undefined ? {} : { fraction: item.fraction })}
                    className="min-w-16 flex-1"
                  />
                ) : null}
              </span>
              {item.detail === undefined ? null : (
                <span className="col-span-full min-w-0 text-sm opacity-80">{item.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
