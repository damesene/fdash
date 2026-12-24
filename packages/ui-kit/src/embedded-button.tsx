import type { MouseEvent } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { FOCUS_RING_INSET } from "./focus-ring.ts";
import { Icon, type IconName } from "./icons.tsx";

/*
 * Icon buttons embedded in a larger element, their host: a tab's X, a job tile's Start, Retry or X
 * (owner decision 2026-12-21). All their geometry is in this file.
 *
 * - The button sits in the host's flow where the host's content puts it, at any depth: the host is
 *   any ancestor with `EMBEDDED_HOST`, with any wrappers (label, icon, flex groups) in between.
 *   Nothing here relies on a direct child relation.
 * - Its visible footprint is the icon and a small gap, `--fd-embedded-size` wide, and never
 *   changes, also while the button is hidden, so the host's content never moves.
 * - Its target is larger, centred on the button (its own `::after`; the button is its containing
 *   block), over the host's text beside it: `--fd-embedded-hit` tall (a finger, `--fd-hit-area`,
 *   on touch) and reaching `--fd-embedded-hit` minus the footprint past it on either side, so a
 *   button at its host's edge, clipped there, still has a target `--fd-embedded-hit` wide. Two
 *   buttons at a host's two ends never overlap in a host at least two targets wide (88 px on
 *   touch; job chips are at least 96 px, a tab has one button).
 * - The host clips it (`overflow: clip`): a browser does not hit-test the clipped part, so no
 *   target reaches past the host's box, on whichever side the button sits. The nearest clipping
 *   ancestor wins: a wrapper in between that clips (`overflow` hidden or clip) narrows the target
 *   to its own box, so wrappers between the host and the button should not clip. The host must
 *   not need anything else to overflow it (menus and tooltips are portals); its own focus ring
 *   and outlines are drawn inside.
 * - Buttons draw above the host's other content (`z-1` inside the host's own stacking context),
 *   so their target wins over the text beside them.
 * - A press never reaches the host: it does not also open the tab or the job.
 */

/** Classes of an element that embeds `EmbeddedButton`s: it clips their targets to its box. */
export const EMBEDDED_HOST = "group/embedded relative isolate overflow-clip";

/**
 * Padding for content after (`start`: the button is before it) or before (`end`) a button that
 * must never lie under its target (a jobs list row's text): the part of the target past the
 * button's footprint.
 */
export const EMBEDDED_CLEAR = {
  start: "pl-[calc(var(--fd-embedded-hit)-var(--fd-embedded-size))]",
  end: "pr-[calc(var(--fd-embedded-hit)-var(--fd-embedded-size))]",
} as const;

export interface EmbeddedButtonProps {
  readonly icon: IconName;
  /** The accessible name and tooltip, naming what it acts on ("Close dst", "Start Copy · a.txt"). */
  readonly label: string;
  readonly onClick: () => void;
  /**
   * `always` (the default): shown; `hover`: shown while a mouse is over the host, never on touch
   * (a tab that is not active). Hidden, it keeps its footprint and takes no press.
   */
  readonly reveal?: "always" | "hover";
  /** The icon's colour: muted (an X), accent (Start) or danger (Retry). */
  readonly tone?: "muted" | "accent" | "danger";
  /** Draws the icon filled (Start's triangle). */
  readonly filled?: boolean;
  /** Shown but not usable now; a press does nothing (and never reaches the host). */
  readonly disabled?: boolean;
  /**
   * A tab stop (a jobs list row that has the list's roving stop: its actions are reached with Tab,
   * m6-accessibility item 1). Off by default: a tab's X and a chip's glyphs are reached otherwise
   * (the tab's menu, the jobs list).
   */
  readonly focusable?: boolean;
}

const TONE = {
  muted: "text-muted-fg hover:text-fg",
  accent: "text-accent",
  danger: "text-danger",
} as const;

/** The footprint both an `EmbeddedButton` and an `EmbeddedMark` take in their host. */
const FOOTPRINT = "w-(--fd-embedded-size) shrink-0 self-stretch [&_svg]:size-4";

/** An icon button embedded in its host (see `EMBEDDED_HOST`). */
export function EmbeddedButton({
  icon,
  label,
  onClick,
  reveal = "always",
  tone = "muted",
  filled = false,
  disabled = false,
  focusable = false,
}: EmbeddedButtonProps) {
  return (
    <Button
      variant="ghost"
      aria-label={label}
      title={label}
      tabIndex={focusable ? 0 : -1}
      aria-disabled={disabled ? true : undefined}
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        if (!disabled) onClick();
      }}
      className={cn(
        FOOTPRINT,
        "z-1 h-auto min-w-0 rounded-none border-0 px-0 hover:bg-transparent",
        FOCUS_RING_INSET,
        // The target, centred on the button and clipped by the host.
        "after:h-[max(100%,var(--fd-embedded-hit))] after:w-[calc(2*var(--fd-embedded-hit)-var(--fd-embedded-size))]",
        TONE[tone],
        reveal === "hover" && "invisible fine:group-hover/embedded:visible",
      )}
    >
      <Icon name={icon} className={cn(filled && "fill-current")} />
    </Button>
  );
}

const MARK_TONE = {
  muted: "text-muted-fg",
  accent: "text-accent",
  partial: "text-job-partial-fg",
} as const;

/**
 * An icon in a host that is no button (a job's queued, done, partly done or cancelled mark), with the footprint
 * of an `EmbeddedButton`, so it stands where the button would; it takes no press.
 */
export function EmbeddedMark({
  icon,
  tone = "muted",
}: {
  readonly icon: IconName;
  readonly tone?: "muted" | "accent" | "partial";
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(FOOTPRINT, "pointer-events-none flex items-center justify-center", MARK_TONE[tone])}
    >
      <Icon name={icon} />
    </span>
  );
}
