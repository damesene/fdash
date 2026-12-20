import type { JobDto } from "@fdash/contracts";
import {
  dismissJobCard,
  INITIAL_JOB_CARD_STATE,
  type JobCardState,
  type JobCards,
  type JobsSummary,
  jobCards,
  jobsSummary,
  nextJobCardChange,
  trackJobCards,
} from "@fdash/web-core";
import { useCallback, useEffect, useId, useState } from "react";

/** The jobs panel's state and the cards in the corner, as every layout gets them. */
export interface JobCorner {
  readonly open: boolean;
  readonly pinned: boolean;
  /** Id of the jobs list element (the indicator's `aria-controls`). */
  readonly panelId: string;
  readonly summary: JobsSummary;
  readonly cards: JobCards;
  readonly toggle: () => void;
  readonly togglePin: () => void;
  readonly dismiss: (jobId: string) => void;
}

/**
 * Keeps the job cards in step with the job list (`trackJobCards`, web-core; from the first loaded
 * list on) and renders again when a card of a successful job is due to hide. The rules live in
 * web-core; this hook only supplies the clock.
 */
export function useJobCorner(jobs: readonly JobDto[], loaded: boolean): JobCorner {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [state, setState] = useState<JobCardState>(INITIAL_JOB_CARD_STATE);
  const [now, setNow] = useState(() => Date.now());
  const panelId = useId();

  useEffect(() => {
    if (!loaded) return;
    const at = Date.now();
    setState((current) => trackJobCards(current, jobs, at));
    setNow(at);
  }, [jobs, loaded]);

  const wait = nextJobCardChange(state, jobs, now);
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [wait]);

  return {
    open,
    pinned,
    panelId,
    summary: jobsSummary(jobs),
    cards: jobCards(state, jobs, now, open),
    toggle: useCallback(() => setOpen((shown) => !shown), []),
    togglePin: useCallback(() => setPinned((kept) => !kept), []),
    dismiss: useCallback((jobId: string) => setState((current) => dismissJobCard(current, jobId)), []),
  };
}
