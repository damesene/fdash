import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { JobTile, type JobTileItem } from "./job-tile.tsx";

export interface JobsBarProps {
  /** The bar's accessible name ("Pending jobs"). */
  readonly label: string;
  /** The pending jobs (and those that just finished), newest first; the bar shows as many as fit. */
  readonly items: readonly JobTileItem[];
  readonly onAction: (jobId: string, commandId: string) => void;
}

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * How many chips fit in the list at their narrowest (`--fd-job-chip-min`), measured from its width
 * on every resize; `undefined` until measured (all are drawn).
 */
function useChipRoom(list: RefObject<HTMLUListElement | null>): number | undefined {
  const [room, setRoom] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const narrowest = px(style.getPropertyValue("--fd-job-chip-min"));
      const gap = px(style.columnGap);
      if (element.clientWidth <= 0 || narrowest <= 0) return;
      setRoom(Math.max(1, Math.floor((element.clientWidth + gap) / (narrowest + gap))));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
  return room;
}

/**
 * The jobs row (owner decisions 2026-12-21): a row of its own above the status lines with a chip
 * per pending job, newest on the left, as many as fit (four on a typical phone, three on a narrow
 * one, more on a desktop, where it spans both panels). It never scrolls sideways: chips that do
 * not fit are left out (the jobs button's counts and the jobs list still have them).
 */
export function JobsBar({ label, items, onAction }: JobsBarProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const room = useChipRoom(listRef);
  const shown = room === undefined ? items : items.slice(0, room);
  return (
    <section
      aria-label={label}
      className="flex min-w-0 items-center overflow-hidden border-t border-border bg-statusbar-bg px-1.5 py-1 coarse:py-1.5"
    >
      <ul ref={listRef} className="m-0 flex min-w-0 flex-1 list-none gap-1.5 p-0">
        {shown.map((item) => (
          <JobTile key={item.id} item={item} shape="chip" onAction={onAction} />
        ))}
      </ul>
    </section>
  );
}
