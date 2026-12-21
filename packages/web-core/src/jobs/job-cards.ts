/**
 * Jobs in the bottom-right corner (owner decision 2026-12-20): a small card per job the user
 * started, above the jobs indicator, and a card per clipboard draft waiting to be pasted ("Not
 * started", MiXplorer style). Which cards show, when a card of a successful job hides and how many
 * fit before "+N more" is decided here; time is passed in (`now`, milliseconds), so the
 * rules are tested without waiting. The app keeps the state, feeds it the job list and draws the
 * cards.
 */
import type { JobDto } from "@fdash/contracts";
import { type ClipboardDraft, clipboardDrafts } from "../clipboard/clipboard.ts";
import { isActiveJob, progressFraction, sortJobs } from "./job-list.ts";

/** How long the card of a job that ended well (done or cancelled) stays before it hides. */
export const JOB_CARD_HIDE_MS = 4000;

/** Cards shown at most; more collapse into "+N more", which opens the jobs panel. */
export const MAX_JOB_CARDS = 3;

interface CardEntry {
  /** When the job was first seen ended (client time); absent while it runs. */
  readonly endedAt?: number;
  readonly dismissed: boolean;
}

/** Which jobs have a card. `null`: a job known without a card (it had ended before the app loaded). */
export interface JobCardState {
  readonly started: boolean;
  readonly entries: ReadonlyMap<string, CardEntry | null>;
}

export const INITIAL_JOB_CARD_STATE: JobCardState = { started: false, entries: new Map() };

/** A job that ended well: its card hides by itself. A failed or interrupted one stays until dismissed. */
function hidesByItself(job: JobDto): boolean {
  return job.status === "succeeded" || job.status === "cancelled";
}

/**
 * Follows the job list. The first list (the app loaded) gives cards to active jobs only; any job
 * that appears later gets one, even when it already ended (a quick copy may finish before its first
 * event arrives). A job that ends is stamped with `now`; one that runs again (resumed) shows again.
 * Clipboard drafts are not tracked: their cards show while they exist ({@link jobCards}). Returns
 * the same state when nothing changed.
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
  const active = isActiveJob(job);
  if (known === undefined) {
    if (job.status === "draft" || (!started && !active)) return null;
    return active ? { dismissed: false } : { dismissed: false, endedAt: now };
  }
  if (known === null) return active ? { dismissed: false } : null;
  if (active) return known.endedAt === undefined && !known.dismissed ? known : { dismissed: false };
  return known.endedAt === undefined ? { ...known, endedAt: now } : known;
}

/** Hides a job's card (its "Dismiss" button); the job stays in the jobs panel. */
export function dismissJobCard(state: JobCardState, jobId: string): JobCardState {
  const known = state.entries.get(jobId);
  if (known === undefined || known === null || known.dismissed) return state;
  return { ...state, entries: new Map(state.entries).set(jobId, { ...known, dismissed: true }) };
}

/**
 * The cards to draw: the drafts waiting to be pasted (newest first), then the jobs (active first,
 * then the newest), and how many more there are.
 */
export interface JobCards {
  readonly drafts: readonly ClipboardDraft[];
  readonly cards: readonly JobDto[];
  readonly more: number;
}

function shown(state: JobCardState, job: JobDto, now: number): boolean {
  const entry = state.entries.get(job.id);
  if (entry === undefined || entry === null || entry.dismissed) return false;
  return !(hidesByItself(job) && entry.endedAt !== undefined && now - entry.endedAt >= JOB_CARD_HIDE_MS);
}

/**
 * The cards in the corner now. None while the jobs panel is open (it lists every job and draft).
 * A draft's card never hides by itself: it stays until the draft is pasted (a cut) or discarded.
 * Drafts come first; beyond {@link MAX_JOB_CARDS} cards together the rest is counted in `more`.
 */
export function jobCards(
  state: JobCardState,
  jobs: readonly JobDto[],
  now: number,
  panelOpen: boolean,
): JobCards {
  if (panelOpen) return { drafts: [], cards: [], more: 0 };
  const drafts = clipboardDrafts(jobs);
  const visible = sortJobs(jobs.filter((job) => shown(state, job, now)));
  const shownDrafts = drafts.slice(0, MAX_JOB_CARDS);
  const room = MAX_JOB_CARDS - shownDrafts.length;
  return {
    drafts: shownDrafts,
    cards: visible.slice(0, room),
    more: drafts.length - shownDrafts.length + Math.max(0, visible.length - room),
  };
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
    if (!shown(state, job, now) || !hidesByItself(job) || entry?.endedAt === undefined) continue;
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
