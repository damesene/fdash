import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { EMBEDDED_CLEAR, EMBEDDED_HOST, EmbeddedButton, EmbeddedMark } from "./embedded-button.tsx";
import { FOCUS_RING_INSET, FOCUS_RING_OUTLINED } from "./focus-ring.ts";
import type { IconName } from "./icons.tsx";
import type { TileAction } from "./tile-action.tsx";

/** One job as a tile: a chip of the jobs bar or a row of the jobs list (owner decision 2026-12-21). */
export interface JobTileItem {
  readonly id: string;
  /** The short label shown, truncated with an ellipsis ("Copy · 3 items"). */
  readonly text: string;
  /** The tile's accessible name and tooltip, the long label (`Copy "a.txt" to /work/dst`). */
  readonly label: string;
  /**
   * `waiting`: not started (tinted); `failed`: failed or interrupted (danger tint and border);
   * `partial`: ended well, but not with everything done (a tint, border and fill of its own);
   * `muted`: cancelled (muted text).
   */
  readonly tone: "plain" | "waiting" | "failed" | "partial" | "muted";
  /**
   * The glyph button at the start: Start (a not-started job), Answer, or another action on the job
   * (Retry on a failed one); its `icon` is the glyph and its `tone` the colour (`primary` draws it
   * filled). A disabled one does nothing (a press never falls through to the details).
   */
  readonly lead?: TileAction & { readonly icon: IconName };
  /** A glyph at the start that is no button: queued (hourglass), done (check), partial (warning) or cancelled. */
  readonly marker?: "queued" | "done" | "partial" | "cancelled";
  /** A few words after a chip's label ("3 skipped"), also said by `details`; a row says them in its detail. */
  readonly note?: string;
  /** The X at the end: Discard, Cancel or Remove (its `icon` defaults to the X). */
  readonly end?: TileAction;
  /** The rest of a chip: opens the job's details. A row has none (its label is text). */
  readonly details?: TileAction;
  /** The background fills from the left (running, or full when done); `fraction` absent while unknown. */
  readonly progress?: { readonly label: string; readonly fraction?: number };
}

const tile = cva(
  // The edge is an outline drawn inside the tile, not a border: a border would be a strip at the
  // tile's edge that no button covers, so a tap right at the edge would miss Start or X.
  // `min-w-0`: a clipping tile is no scroll container, so as a grid or flex item it would grow to
  // its content's width without it.
  "flex min-w-0 items-stretch rounded-md text-sm outline -outline-offset-1 aria-current:outline-2 aria-current:outline-accent",
  {
    variants: {
      tone: {
        plain: "bg-job-chip-bg text-fg outline-job-chip-border",
        waiting: "bg-job-waiting-bg text-fg outline-job-chip-border",
        failed: "bg-job-failed-bg text-danger outline-job-failed-border",
        partial: "bg-job-chip-bg text-fg outline-job-partial-fg",
        muted: "bg-job-chip-bg text-muted-fg outline-job-chip-border",
      },
      shape: {
        chip: "h-(--fd-job-chip-height) max-w-(--fd-job-chip-max) min-w-(--fd-job-chip-min) flex-1",
        row: "min-h-(--fd-job-chip-height) w-full",
      },
    },
  },
);

const MARKER_ICONS = { queued: "queued", done: "done", partial: "partial", cancelled: "cancel" } as const;
const MARKER_TONES = { queued: "muted", done: "accent", partial: "partial", cancelled: "muted" } as const;

/**
 * The label's room beside the glyphs (owner decision 2026-12-21, the mockup's panel D): the glyphs
 * are `EmbeddedButton`s (or an `EmbeddedMark`) at the tile's ends, close to its edges, their
 * targets centred on them and clipped by the tile. A chip's label may run under a target, a row's
 * never does.
 */
function padding(item: JobTileItem, shape: "chip" | "row"): string {
  const start = item.lead !== undefined || item.marker !== undefined;
  const end = item.end !== undefined;
  if (shape === "row") {
    return cn(start ? EMBEDDED_CLEAR.start : "pl-2.5", end ? EMBEDDED_CLEAR.end : "pr-2.5");
  }
  return cn(start ? "pl-0.5" : "pl-2.5", end ? "pr-0.5" : "pr-2.5");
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
  roving,
}: {
  readonly item: JobTileItem;
  readonly shape: "chip" | "row";
  /** A glyph or the details were pressed: the tile's job and the action's `id`. */
  readonly onAction: (jobId: string, actionId: string) => void;
  /** The row the list shows in view (a chip's details). */
  readonly current?: boolean;
  /** A row's second line: details and extra buttons. */
  readonly children?: ReactNode;
  /**
   * A row of the jobs list's roving composite (m6-accessibility item 1): focusable, the list's
   * tab stop when `stop` (its glyphs are then tab stops too), else reached with the arrow keys.
   */
  readonly roving?: { readonly stop: boolean };
}) {
  const run = (action: TileAction) => {
    if (action.disabled !== true) onAction(item.id, action.id);
  };
  const { lead, end, progress, details, marker } = item;
  const percent =
    progress?.fraction === undefined
      ? undefined
      : Math.round(Math.min(1, Math.max(0, progress.fraction)) * 100);
  const stop = roving?.stop === true;
  const focusable =
    roving === undefined ? {} : { tabIndex: stop ? 0 : -1, "data-autofocus": stop ? "" : undefined };
  return (
    <li
      aria-label={item.label}
      data-job-id={item.id}
      aria-current={current ? "true" : undefined}
      {...focusable}
      className={cn(
        tile({ tone: item.tone, shape }),
        EMBEDDED_HOST,
        roving !== undefined && FOCUS_RING_OUTLINED,
      )}
    >
      {progress === undefined ? null : (
        <span
          role="progressbar"
          aria-label={progress.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className={cn(
            // Behind the mark and the edge: positioned content would be painted over both.
            "pointer-events-none absolute inset-y-0 left-0 -z-1",
            item.tone === "partial" ? "bg-job-partial-bg" : "bg-job-progress-bg",
            percent === undefined ? "w-1/3 animate-pulse motion-reduce:animate-none" : "w-(--progress)",
          )}
          style={{ "--progress": percent === undefined ? undefined : `${percent}%` }}
        />
      )}
      {marker === undefined || lead !== undefined ? null : (
        <EmbeddedMark icon={MARKER_ICONS[marker]} tone={MARKER_TONES[marker]} />
      )}
      {lead === undefined ? null : (
        <EmbeddedButton
          icon={lead.icon}
          label={lead.label}
          tone={lead.tone === "danger" ? "danger" : lead.tone === undefined ? "muted" : "accent"}
          filled={lead.tone === "primary"}
          disabled={lead.disabled === true}
          focusable={stop}
          onClick={() => run(lead)}
        />
      )}
      {details === undefined ? (
        <div
          className={cn(
            "relative flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-1",
            padding(item, shape),
          )}
        >
          <span className="min-w-0 truncate">{item.text}</span>
          {children}
        </div>
      ) : (
        <Button
          variant="ghost"
          aria-label={details.label}
          title={item.label}
          onClick={() => run(details)}
          className={cn(
            "h-full min-w-0 flex-1 justify-start rounded-none border-0 text-[color:inherit]",
            FOCUS_RING_INSET,
            padding(item, shape),
          )}
        >
          <span className="min-w-0 truncate">{item.text}</span>
          {item.note === undefined ? null : (
            <span className="max-w-2/3 shrink-0 truncate text-meta text-job-partial-fg">{item.note}</span>
          )}
        </Button>
      )}
      {end === undefined ? null : (
        <EmbeddedButton
          icon={end.icon ?? "discard"}
          label={end.label}
          disabled={end.disabled === true}
          focusable={stop}
          onClick={() => run(end)}
        />
      )}
    </li>
  );
}
