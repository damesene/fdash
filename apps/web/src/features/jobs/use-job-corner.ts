import type { JobDto } from "@fdash-app/contracts";
import {
  dismissJobCard,
  INITIAL_JOB_CARD_STATE,
  type JobCardState,
  type JobCards,
  type JobsSummary,
  jobCards,
  jobsSummary,
  lingeringJobs,
  nextLingerChange,
  trackJobCards,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useId, useRef, useState } from "react";

/** The jobs panel's state and the cards in the corner, as every layout gets them. */
export interface JobCorner {
  readonly open: boolean;
  readonly pinned: boolean;
  /** Id of the jobs list element (the indicator's `aria-controls`). */
  readonly panelId: string;
  readonly summary: JobsSummary;
  readonly cards: JobCards;
  /** The jobs that finished well a moment ago, whose chips linger on the jobs bar (web-core). */
  readonly lingering: ReadonlySet<string>;
  /** The job the list scrolls to (a jobs bar chip's details); `undefined`: none. */
  readonly focusJobId: string | undefined;
  /** The jobs list row that has keyboard focus (keys run job commands on it); `undefined`: none. */
  readonly focusedRow: string | undefined;
  readonly focusRow: (jobId: string | null) => void;
  readonly toggle: () => void;
  /** Opens the jobs list (from an error in the status line). */
  readonly openList: () => void;
  /** Opens the jobs list with this job in view. */
  readonly show: (jobId: string) => void;
  readonly togglePin: () => void;
  readonly dismiss: (jobId: string) => void;
}

/**
 * Keeps the job cards in step with the job list (`trackJobCards`, web-core; from the first loaded
 * list on) and renders again when the chip of a job that finished well is due to leave the jobs
 * bar (`nextLingerChange`). The rules live in web-core; this hook only supplies the clock (`now`,
 * injected: `Platform.now`).
 */
export function useJobCorner(jobs: readonly JobDto[], loaded: boolean, now: () => number): JobCorner {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focusJobId, setFocusJobId] = useState<string | undefined>(undefined);
  const [focusedRow, setFocusedRow] = useState<string | undefined>(undefined);
  const [state, setState] = useState<JobCardState>(INITIAL_JOB_CARD_STATE);
  const [time, setTime] = useState(now);
  const clock = useRef(now);
  clock.current = now;
  const panelId = useId();

  useEffect(() => {
    if (!loaded) return;
    const at = clock.current();
    setState((current) => trackJobCards(current, jobs, at));
    setTime(at);
  }, [jobs, loaded]);

  const wait = nextLingerChange(state, jobs, time);
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => setTime(clock.current()), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [wait]);

  return {
    open,
    pinned,
    panelId,
    summary: jobsSummary(jobs),
    cards: jobCards(state, jobs, open),
    lingering: lingeringJobs(state, jobs, time),
    focusJobId,
    focusedRow,
    focusRow: useCallback((jobId: string | null) => setFocusedRow(jobId ?? undefined), []),
    toggle: useCallback(() => {
      setFocusJobId(undefined);
      setOpen((shown) => !shown);
    }, []),
    openList: useCallback(() => {
      setFocusJobId(undefined);
      setOpen(true);
    }, []),
    show: useCallback((jobId: string) => {
      setFocusJobId(jobId);
      setOpen(true);
    }, []),
    togglePin: useCallback(() => setPinned((kept) => !kept), []),
    dismiss: useCallback((jobId: string) => setState((current) => dismissJobCard(current, jobId)), []),
  };
}
