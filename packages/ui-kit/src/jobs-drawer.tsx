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
}

/** The jobs drawer (brief 11.8): every job of the user with its state, progress and actions. */
export function JobsDrawer({ id, title, emptyText, progressLabel, items, onAction }: JobsDrawerProps) {
  return (
    <section id={id} aria-label={title} className="fd-jobs">
      <h2>{title}</h2>
      {items.length === 0 ? (
        <p>{emptyText}</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id} aria-label={item.label} className="fd-job">
              <span className="fd-job-label">{item.label}</span>
              <span className="fd-job-status">{item.status}</span>
              {item.showProgress ? (
                <progress
                  aria-label={progressLabel(item.label)}
                  max={1}
                  {...(item.fraction === undefined ? {} : { value: item.fraction })}
                />
              ) : null}
              {item.detail === undefined ? null : <span className="fd-job-detail">{item.detail}</span>}
              <span className="fd-job-actions">
                {item.actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    aria-label={action.name}
                    onClick={() => onAction(item.id, action.id)}
                  >
                    {action.label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
