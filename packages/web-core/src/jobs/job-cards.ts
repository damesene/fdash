/**
 * Outcomes in the desktop's bottom-right corner (owner decisions 2026-12-20 and 2026-12-21): the
 * jobs bar shows what is pending (drafts, queued, running, asking), so the corner shows only how
 * jobs ended: a short card when a job finishes while the app watches. A card of a job that ended
 * well (done, cancelled) hides by itself after {@link JOB_CARD_HIDE_MS}; a failed job's card, and
 * a plugin task's card with a report or a plan to review, stay until dismissed. Which cards show,
 * when they hide and how many fit before "+N more" is decided here; time is passed in (`now`,
 * milliseconds), so the rules are tested without waiting. The app keeps the state, feeds it the
 * job list and draws the cards.
 */
import type { JobDto } from "@fdash/contracts";
import { type ClipboardDraft, clipboardDrafts } from "../clipboard/clipboard.ts";
import { isActiveJob, progressFraction, sortJobs } from "./job-list.ts";

/** How long the card of a job that ended well (done or cancelled) stays before it hides. */
export const JOB_CARD_HIDE_MS = 4000;

/** Cards shown at most; more collapse into "+N more", which opens the jobs panel. */
export const MAX_JOB_CARDS = 3;

interface CardEntry {
  /** When the job was first seen ended (client time); absent while it is not finished. */
  readonly endedAt?: number;
  readonly dismissed: boolean;
}

/** Which jobs have a card. `null`: a job known without a card (it had ended before the app loaded). */
export interface JobCardState {
  readonly started: boolean;
  readonly entries: ReadonlyMap<string, CardEntry | null>;
}

export const INITIAL_JOB_CARD_STATE: JobCardState = { started: false, entries: new Map() };

/** A job whose outcome waits for the user: a failure, a plugin task's report or proposed plan. */
function staysUntilDismissed(job: JobDto): boolean {
  if (job.status === "failed" || job.status === "interrupted") return true;
  return job.kind === "pluginTask" && (job.result?.report !== undefined || job.result?.planId !== undefined);
}

/** An outcome: the job ended, or was interrupted while the app watched. */
function ended(job: JobDto): boolean {
  return !isActiveJob(job) && job.status !== "draft";
}

/**
 * Follows the job list. The first list (the app loaded) gives no card to jobs that ended already;
 * any job seen pending, or appearing later, gets one when it ends (a quick copy may finish before
 * its first event arrives). A job that ends is stamped with `now`; one that runs again (resumed)
 * loses its card until it ends again. Returns the same state when nothing changed.
 */
export function trackJobCards(state: JobCardState, jobs: readonly JobDto[], now: number): JobCardState {
  const entries = new Map<string, CardEntry | null>();
  let changed = !state.started || state.entries.size !== jobs.length;
  for (const job of jobs) {
    const known = state.entries.get(job.id);
    const next = nextEntry(state.started, known, job, now);
    if (next !== known) changed = true;
    entries.set(job.id, next);
  }
  return changed ? { started: true, entries } : state;
}

function nextEntry(
  started: boolean,
  known: CardEntry | null | undefined,
  job: JobDto,
  now: number,
): CardEntry | null {
  if (known === undefined) {
    if (!started && ended(job)) return null;
    return ended(job) ? { dismissed: false, endedAt: now } : { dismissed: false };
  }
  if (!ended(job))
    return known !== null && known.endedAt === undefined && !known.dismissed ? known : { dismissed: false };
  if (known === null) return null;
  return known.endedAt === undefined ? { ...known, endedAt: now } : known;
}

/** Hides a job's card (its "Dismiss" button); the job stays in the jobs panel. */
export function dismissJobCard(state: JobCardState, jobId: string): JobCardState {
  const known = state.entries.get(jobId);
  if (known === undefined || known === null || known.dismissed) return state;
  return { ...state, entries: new Map(state.entries).set(jobId, { ...known, dismissed: true }) };
}

/** The outcome cards to draw, newest first, and how many more there are. */
export interface JobCards {
  readonly cards: readonly JobDto[];
  readonly more: number;
}

function shown(state: JobCardState, job: JobDto, now: number): boolean {
  const entry = state.entries.get(job.id);
  if (entry === undefined || entry === null || entry.dismissed || entry.endedAt === undefined) return false;
  // A retried failure gives way to its retry, whose own outcome gets a card.
  if (!ended(job) || job.retriedAs !== undefined) return false;
  return staysUntilDismissed(job) || now - entry.endedAt < JOB_CARD_HIDE_MS;
}

/**
 * The outcome cards in the corner now, newest first; none while the jobs panel is open (it lists
 * every job). Beyond {@link MAX_JOB_CARDS} the rest is counted in `more`.
 */
export function jobCards(
  state: JobCardState,
  jobs: readonly JobDto[],
  now: number,
  panelOpen: boolean,
): JobCards {
  if (panelOpen) return { cards: [], more: 0 };
  const visible = sortJobs(jobs.filter((job) => shown(state, job, now)));
  return { cards: visible.slice(0, MAX_JOB_CARDS), more: Math.max(0, visible.length - MAX_JOB_CARDS) };
}

/**
 * The jobs list (the corner panel, the phone's sheet): the drafts waiting to be pasted at the top,
 * newest first, then the other jobs in the order they came.
 */
export function jobsPanelList(jobs: readonly JobDto[]): {
  readonly drafts: readonly ClipboardDraft[];
  readonly jobs: readonly JobDto[];
} {
  return { drafts: clipboardDrafts(jobs), jobs: jobs.filter((job) => job.status !== "draft") };
}

/** Milliseconds until the next card hides by itself (the app re-renders then); `undefined`: none will. */
export function nextJobCardChange(
  state: JobCardState,
  jobs: readonly JobDto[],
  now: number,
): number | undefined {
  let next: number | undefined;
  for (const job of jobs) {
    const entry = state.entries.get(job.id);
    if (!shown(state, job, now) || staysUntilDismissed(job) || entry?.endedAt === undefined) continue;
    const wait = entry.endedAt + JOB_CARD_HIDE_MS - now;
    next = next === undefined ? wait : Math.min(next, wait);
  }
  return next;
}

/**
 * What the jobs bar's All jobs button counts: active jobs and their progress together, drafts
 * waiting, and failed jobs still listed.
 */
export interface JobsSummary {
  /** Jobs queued, running, waiting for an answer or cancelling. */
  readonly active: number;
  /** Of `active`, the jobs still queued (not started by the core yet). */
  readonly queued: number;
  /** Clipboard drafts waiting to be pasted ("Not started"). */
  readonly waiting: number;
  /** Failed or interrupted jobs still in the list (until the user removes them). */
  readonly failed: number;
  /** Done percentage of the active jobs whose totals are known (their mean), rounded; else absent. */
  readonly percent?: number;
}

export function jobsSummary(jobs: readonly JobDto[]): JobsSummary {
  const active = jobs.filter(isActiveJob);
  const counts = {
    active: active.length,
    queued: active.filter((job) => job.status === "queued").length,
    waiting: clipboardDrafts(jobs).length,
    failed: jobs.filter(
      (job) => (job.status === "failed" || job.status === "interrupted") && job.retriedAs === undefined,
    ).length,
  };
  const fractions = active.flatMap((job) => {
    const fraction = progressFraction(job);
    return fraction === undefined ? [] : [fraction];
  });
  if (fractions.length === 0) return counts;
  const mean = fractions.reduce((sum, fraction) => sum + fraction, 0) / fractions.length;
  return { ...counts, percent: Math.round(mean * 100) };
}
