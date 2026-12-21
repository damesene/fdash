import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/** A glyph button of a tile: the command it runs on the tile's job and its accessible name. */
export interface JobTileButton {
  readonly commandId: string;
  /** The accessible name and tooltip, naming the job ("Start Copy · 3 items here"). */
  readonly name: string;
  /** Shown but not usable now; a press does nothing (it never falls through to the details). */
  readonly disabled?: boolean;
}

/** One job as a tile: a chip of the jobs bar or a row of the jobs list (owner decision 2026-12-21). */
export interface JobTileItem {
  readonly id: string;
  /** The short label shown, truncated with an ellipsis ("Copy · 3 items"). */
  readonly label: string;
  /** The tile's accessible name and tooltip, the long label (`Copy "a.txt" to /work/dst`). */
  readonly name: string;
  /**
   * `waiting`: not started (tinted); `failed`: failed or interrupted (danger tint and border);
   * `muted`: cancelled (muted text).
   */
  readonly tone: "plain" | "waiting" | "failed" | "muted";
  /** The glyph button at the start: Start (a not-started job), Retry (a failed one) or Answer. */
  readonly lead?: JobTileButton & { readonly icon: "start" | "retry" | "answer" };
  /** A glyph at the start that is no button: queued (hourglass), done (check) or cancelled. */
  readonly marker?: "queued" | "done" | "cancelled";
  /** The X at the end: Discard, Cancel or Remove. */
  readonly end?: JobTileButton;
  /** The rest of a chip: opens the job's details. A row has none (its label is text). */
  readonly details?: JobTileButton;
  /** The background fills from the left (running, or full when done); `fraction` absent while unknown. */
  readonly progress?: { readonly label: string; readonly fraction?: number };
}

const tile = cva(
  // The edge is an outline drawn inside the tile, not a border: a border would be a strip at the
  // tile's edge that no button covers, so a tap right at the edge would miss Start or X.
  "relative flex items-stretch overflow-hidden rounded-md text-sm outline -outline-offset-1 aria-current:outline-2 aria-current:outline-accent",
  {
    variants: {
      tone: {
        plain: "bg-job-chip-bg text-fg outline-job-chip-border",
        waiting: "bg-job-waiting-bg text-fg outline-job-chip-border",
        failed: "bg-job-failed-bg text-danger outline-job-failed-border",
        muted: "bg-job-chip-bg text-muted-fg outline-job-chip-border",
      },
      shape: {
        chip: "h-(--fd-job-chip-height) max-w-(--fd-job-chip-max) min-w-(--fd-job-chip-min) flex-1",
        row: "min-h-(--fd-job-chip-height) w-full",
      },
    },
  },
);

/**
 * The glyph buttons' targets: from the tile's edge `--fd-job-chip-target` inwards (40 px on touch),
 * the tile's full height, lying over the label's ends; the glyph sits close to the edge and the
 * label follows right after it (owner decision 2026-12-21, the mockup's panel D). The tile clips
 * everything inside it (`overflow-hidden`), the buttons' own touch extension included, so no
 * target ever reaches outside the tile.
 */
const TARGET =
  "absolute inset-y-0 h-full w-(--fd-job-chip-target) min-w-0 rounded-none border-0 px-1.5 focus-visible:ring-inset [&_svg]:size-4";

const MARKER_ICONS = { queued: "queued", done: "done", cancelled: "cancel" } as const;

/** The label's room beside the glyphs: a chip's label may run under a target, a row's never does. */
function padding(item: JobTileItem, shape: "chip" | "row"): string {
  const start = item.lead !== undefined || item.marker !== undefined;
  const end = item.end !== undefined;
  if (shape === "row") {
    return cn(start ? "pl-(--fd-job-chip-target)" : "pl-2.5", end ? "pr-(--fd-job-chip-target)" : "pr-2.5");
  }
  return cn(start ? "pl-7" : "pl-2.5", end ? "pr-7" : "pr-2.5");
}

/**
 * A job as a tile: Start, Retry or Answer at the start, the label (a chip's details button, or a
 * row's text with a second line below it), the X at the end, and the progress fill behind them.
 * The jobs bar draws its chips with it and the jobs list its rows, so both look and act alike.
 */
export function JobTile({
  item,
  shape,
  onAction,
  current = false,
  children,
}: {
  readonly item: JobTileItem;
  readonly shape: "chip" | "row";
  readonly onAction: (jobId: string, commandId: string) => void;
  /** The row the list shows in view (a chip's details). */
  readonly current?: boolean;
  /** A row's second line: details and extra buttons. */
  readonly children?: ReactNode;
}) {
  const run = (button: JobTileButton) => {
    if (button.disabled !== true) onAction(item.id, button.commandId);
  };
  const { lead, end, progress, details, marker } = item;
  const percent =
    progress?.fraction === undefined
      ? undefined
      : Math.round(Math.min(1, Math.max(0, progress.fraction)) * 100);
  return (
    <li
      aria-label={item.name}
      data-job-id={item.id}
      aria-current={current ? "true" : undefined}
      className={tile({ tone: item.tone, shape })}
    >
      {progress === undefined ? null : (
        <span
          role="progressbar"
          aria-label={progress.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 bg-job-progress-bg",
            percent === undefined ? "w-1/3 animate-pulse" : "w-(--progress)",
          )}
          style={{ "--progress": percent === undefined ? undefined : `${percent}%` }}
        />
      )}
      {details === undefined ? (
        <div
          className={cn(
            "relative flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-1",
            padding(item, shape),
          )}
        >
          <span className="min-w-0 truncate">{item.label}</span>
          {children}
        </div>
      ) : (
        <Button
          variant="ghost"
          aria-label={details.name}
          title={item.name}
          onClick={() => run(details)}
          className={cn(
            "h-full min-w-0 flex-1 justify-start rounded-none border-0 text-[color:inherit] focus-visible:ring-inset",
            padding(item, shape),
          )}
        >
          <span className="min-w-0 truncate">{item.label}</span>
        </Button>
      )}
      {marker === undefined || lead !== undefined ? null : (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 flex items-center pl-1.5 [&_svg]:size-4",
            marker === "done" ? "text-accent" : "text-muted-fg",
          )}
        >
          <Icon name={MARKER_ICONS[marker]} />
        </span>
      )}
      {lead === undefined ? null : (
        <Button
          variant="ghost"
          aria-label={lead.name}
          title={lead.name}
          aria-disabled={lead.disabled === true ? true : undefined}
          onClick={() => run(lead)}
          className={cn(
            TARGET,
            "left-0 justify-start",
            lead.icon === "retry" ? "text-danger" : "text-accent",
          )}
        >
          <Icon name={lead.icon} className={cn(lead.icon === "start" && "fill-current")} />
        </Button>
      )}
      {end === undefined ? null : (
        <Button
          variant="ghost"
          aria-label={end.name}
          title={end.name}
          aria-disabled={end.disabled === true ? true : undefined}
          onClick={() => run(end)}
          className={cn(TARGET, "right-0 justify-end text-muted-fg")}
        >
          <Icon name="discard" />
        </Button>
      )}
    </li>
  );
}
