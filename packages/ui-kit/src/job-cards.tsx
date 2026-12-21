import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { ProgressBar } from "./progress-bar.tsx";
import { type TileAction, TileActionButton } from "./tile-action.tsx";

export interface JobCardItem {
  readonly id: string;
  readonly label: string;
  /** Translated state, e.g. "Running", "Failed: disk full" or a draft's "Not started". */
  readonly status: string;
  /** A failed or interrupted job: drawn as an error. */
  readonly failed: boolean;
  readonly showProgress: boolean;
  /** Done fraction from 0 to 1; absent while unknown. */
  readonly fraction?: number;
  /** Its buttons, in order; each one's `label` names the job too. */
  readonly actions: readonly TileAction[];
}

export interface JobCardsProps {
  /** Accessible name of the list of cards. */
  readonly label: string;
  readonly progressLabel: (label: string) => string;
  readonly cards: readonly JobCardItem[];
  /** "+N more": cards that did not fit; it opens the jobs panel. */
  readonly more?: { readonly label: string; readonly onOpen: () => void };
  readonly onAction: (jobId: string, actionId: string) => void;
}

/**
 * Small cards of the user's jobs stacked above the jobs indicator (owner decision 2026-12-20): the
 * name, the state, a progress bar while the job runs and its actions; a clipboard draft's card says
 * "Not started" and offers Start (an icon) and an X. Their container sits in the
 * bottom-right corner of the positioned element around it; clicks pass through the gaps.
 */
export function JobCards({ label, progressLabel, cards, more, onAction }: JobCardsProps) {
  if (cards.length === 0 && more === undefined) return null;
  return (
    <section
      aria-label={label}
      className="pointer-events-none absolute right-2 bottom-full z-30 mb-2 grid w-[min(24rem,calc(100vw-1rem))] gap-2"
    >
      <ul className="m-0 grid list-none gap-2 p-0">
        {cards.map((card) => (
          <li
            key={card.id}
            aria-label={card.label}
            className={cn(
              "pointer-events-auto grid gap-1 rounded-md border bg-surface p-2 text-fg shadow-md wrap-anywhere",
              card.failed ? "border-danger" : "border-border",
            )}
          >
            <span className="font-semibold">{card.label}</span>
            <span className={cn("text-meta", card.failed ? "text-danger" : "text-muted-fg")}>
              {card.status}
            </span>
            {card.showProgress ? (
              <ProgressBar
                label={progressLabel(card.label)}
                {...(card.fraction === undefined ? {} : { fraction: card.fraction })}
              />
            ) : null}
            {card.actions.length === 0 ? null : (
              <span className="flex items-center justify-end gap-(--fd-control-gap)">
                {card.actions.map((action) => (
                  <TileActionButton
                    key={action.id}
                    action={action}
                    size="sm"
                    onClick={() => onAction(card.id, action.id)}
                  />
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
      {more === undefined ? null : (
        <Button className="pointer-events-auto justify-self-end shadow-md" onClick={more.onOpen}>
          {more.label}
        </Button>
      )}
    </section>
  );
}
