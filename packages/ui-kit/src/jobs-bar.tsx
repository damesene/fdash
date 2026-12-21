import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./button.tsx";
import { type CountBadge, CountBadges } from "./count-badges.tsx";
import { Icon } from "./icons.tsx";
import { JobTile, type JobTileItem } from "./job-tile.tsx";

export interface JobsBarProps {
  /** The bar's accessible name ("Pending jobs"). */
  readonly label: string;
  /** The pending jobs (and those that just finished), newest first; the bar shows as many as fit. */
  readonly items: readonly JobTileItem[];
  /** The "All jobs" button at the right end: its name with its counts, the badges, the list it opens. */
  readonly all: {
    readonly name: string;
    readonly badges: readonly CountBadge[];
    readonly expanded: boolean;
    readonly controls?: string;
  };
  readonly onAction: (jobId: string, commandId: string) => void;
  readonly onAll: () => void;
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
 * The jobs bar (owner decision 2026-12-21): a bar of its own with a chip per pending job, newest
 * on the left, as many as fit (three on a typical phone, two on a narrow one, more on a desktop),
 * and "All jobs" at the right end with the pending and failed counts. It never scrolls sideways:
 * chips that do not fit are left out (the counts and the jobs list still have them).
 */
export function JobsBar({ label, items, all, onAction, onAll }: JobsBarProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const room = useChipRoom(listRef);
  const shown = room === undefined ? items : items.slice(0, room);
  return (
    <section
      aria-label={label}
      className="flex min-w-0 items-center gap-1.5 overflow-hidden border-t border-border bg-statusbar-bg px-1.5 py-1 coarse:py-1.5"
    >
      <ul ref={listRef} className="m-0 flex min-w-0 flex-1 list-none gap-1.5 p-0">
        {shown.map((item) => (
          <JobTile key={item.id} item={item} shape="chip" onAction={onAction} />
        ))}
      </ul>
      <Button
        variant="ghost"
        aria-label={all.name}
        title={all.name}
        aria-expanded={all.expanded}
        aria-controls={all.expanded ? all.controls : undefined}
        onClick={onAll}
        className="gap-1 px-1.5 coarse:min-w-hit [&_svg]:size-(--fd-icon-size)"
      >
        <Icon name="jobs" />
        <CountBadges badges={all.badges} placement="inline" />
      </Button>
    </section>
  );
}
