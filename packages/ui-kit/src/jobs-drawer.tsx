import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "./cn.ts";
import { JobTile, type JobTileItem } from "./job-tile.tsx";
import { type TileAction, TileActionButton } from "./tile-action.tsx";

/** A job as a row of the jobs list: its tile (as its chip on the jobs bar) and a second line. */
export interface JobRowItem extends JobTileItem {
  /** The second, smaller line: the state, the item being worked on, the error. */
  readonly detail?: string;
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
  return (
    <section id={id} aria-label={title} className={cn("flex min-h-0 flex-col wrap-anywhere", className)}>
      {showHeading || headerAction !== undefined ? (
        <div className="flex shrink-0 items-center justify-end gap-2 px-4 py-2">
          {showHeading ? <h2 className="m-0 flex-1 text-base font-semibold">{title}</h2> : null}
          {headerAction}
        </div>
      ) : null}
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto px-4 pb-2">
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
                >
                  {item.detail === undefined && item.actions.length === 0 ? null : (
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-meta">
                      {item.detail === undefined ? null : <span className="min-w-0">{item.detail}</span>}
                      {item.actions.map((action) => (
                        <TileActionButton
                          key={action.id}
                          action={action}
                          size="sm"
                          onClick={() => onAction(item.id, action.id)}
                        />
                      ))}
                    </span>
                  )}
                </JobTile>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
