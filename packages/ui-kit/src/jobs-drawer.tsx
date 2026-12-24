import { type FocusEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "./cn.ts";
import { JobTile, type JobTileItem } from "./job-tile.tsx";
import { type TileAction, TileActionButton } from "./tile-action.tsx";

/** A job as a row of the jobs list: its tile (as its chip on the jobs bar) and a second line. */
export interface JobRowItem extends JobTileItem {
  /** The second, smaller line: the state, the item being worked on, the error. */
  readonly detail?: string;
  /** What the job warned about, a line each below the detail. */
  readonly warnings?: readonly string[];
  /** Text buttons after the detail (a plugin task's Report or Review); the glyphs are the tile's. */
  readonly actions: readonly TileAction[];
}

/** A group of rows under a small heading ("Pending", "Finished"); an empty group is not drawn. */
export interface JobsSection {
  readonly title: string;
  readonly items: readonly JobRowItem[];
}

export interface JobsDrawerProps {
  /** Element id, for the toggle's `aria-controls`. */
  readonly id?: string;
  readonly title: string;
  readonly emptyText: string;
  readonly sections: readonly JobsSection[];
  /** A glyph or a button of a row was pressed: the row's job and the action's `id`. */
  readonly onAction: (jobId: string, actionId: string) => void;
  /** Controls at the end of the heading row ("Clear finished", the corner panel's pin). */
  readonly headerAction?: ReactNode;
  /** Whether the heading shows; a frame around the list that names it already hides it (the controls stay). */
  readonly showHeading?: boolean;
  readonly className?: string;
  /** The job shown in view and marked current (a jobs bar chip's details). */
  readonly focusId?: string;
  /**
   * The row that holds keyboard focus (itself or one of its buttons), `null` once focus leaves
   * the list: keys bound to job commands act on its job (m6-accessibility item 1).
   */
  readonly onFocusRow?: (jobId: string | null) => void;
}

const NEXT_ROW: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => Math.min(count - 1, index + 1),
  ArrowUp: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: (_index, count) => count - 1,
};

/**
 * The rows as one roving composite (m6-accessibility item 1): one row is the list's tab stop (the
 * last one focused, else the job in view, else the first); the arrow keys, Home and End move focus
 * between the rows of both groups; Tab goes on to the focused row's buttons.
 */
function useRovingRows(
  list: { readonly current: HTMLDivElement | null },
  ids: readonly string[],
  focusId: string | undefined,
  onFocusRow: ((jobId: string | null) => void) | undefined,
) {
  const [last, setLast] = useState<string | undefined>(undefined);
  const stop =
    last !== undefined && ids.includes(last)
      ? last
      : focusId !== undefined && ids.includes(focusId)
        ? focusId
        : ids[0];
  const rowOf = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>("[data-job-id]") : null;
  return {
    stop,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const next = NEXT_ROW[event.key];
      const row = rowOf(event.target);
      if (next === undefined || row === null || row !== event.target) return;
      event.preventDefault();
      const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-job-id]") ?? [])];
      rows[next(rows.indexOf(row), rows.length)]?.focus();
    },
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      const id = rowOf(event.target)?.dataset.jobId;
      if (id === undefined) return;
      setLast(id);
      onFocusRow?.(id);
    },
    onBlur: (event: FocusEvent<HTMLDivElement>) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !event.currentTarget.contains(next)) onFocusRow?.(null);
    },
  };
}

/**
 * The jobs list (brief 11.8, owner decision 2026-12-21): every job of the user as a row that looks
 * like its chip on the jobs bar (the same label, fill, colours and glyphs), with the details on a
 * second smaller line; the pending jobs first, then the finished ones. The heading row (the title
 * and the controls such as "Clear finished" at its end) stays put; only the rows below it scroll
 * (owner decision 2026-12-21), so a parent gives the list its height and does not scroll itself.
 */
export function JobsDrawer({
  id,
  title,
  emptyText,
  sections,
  onAction,
  headerAction,
  showHeading = true,
  className,
  focusId,
  onFocusRow,
}: JobsDrawerProps) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusId === undefined) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-job-id]") ?? [];
    const row = [...rows].find((candidate) => candidate.dataset.jobId === focusId);
    // jsdom has no scrollIntoView.
    row?.scrollIntoView?.({ block: "nearest" });
  }, [focusId]);
  const shown = sections.filter((section) => section.items.length > 0);
  const roving = useRovingRows(
    listRef,
    shown.flatMap((section) => section.items.map((item) => item.id)),
    focusId,
    onFocusRow,
  );
  return (
    <section id={id} aria-label={title} className={cn("flex min-h-0 flex-col wrap-anywhere", className)}>
      {showHeading || headerAction !== undefined ? (
        <div className="flex shrink-0 items-center justify-end gap-2 px-4 py-2">
          {showHeading ? <h2 className="m-0 flex-1 text-base font-semibold">{title}</h2> : null}
          {headerAction}
        </div>
      ) : null}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the focusable rows inside (a roving composite). */}
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-auto px-4 pb-2"
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
        onBlur={roving.onBlur}
      >
        {shown.length === 0 ? <p className="m-0">{emptyText}</p> : null}
        {shown.map((section) => (
          <div key={section.title} className="mb-2 grid gap-1">
            <h3 className="m-0 text-meta font-semibold text-muted-fg uppercase">{section.title}</h3>
            <ul aria-label={section.title} className="m-0 grid list-none gap-1.5 p-0">
              {section.items.map((item) => (
                <JobTile
                  key={item.id}
                  item={item}
                  shape="row"
                  onAction={onAction}
                  current={item.id === focusId}
                  roving={{ stop: item.id === roving.stop }}
                >
                  {item.detail === undefined && item.actions.length === 0 ? null : (
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-meta">
                      {item.detail === undefined ? null : <span className="min-w-0">{item.detail}</span>}
                      {item.actions.map((action) => (
                        <TileActionButton
                          key={action.id}
                          action={action}
                          size="sm"
                          tabIndex={item.id === roving.stop ? 0 : -1}
                          onClick={() => onAction(item.id, action.id)}
                        />
                      ))}
                    </span>
                  )}
                  {item.warnings?.map((warning, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a finished job's warnings never change order, and two may be equal.
                    <span key={index} className="min-w-0 text-meta text-muted-fg">
                      {warning}
                    </span>
                  ))}
                </JobTile>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
