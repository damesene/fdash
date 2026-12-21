import type { ReactNode } from "react";
import { JobsBarSlot } from "../jobs-bar-slot.tsx";
import { JobsListPanel } from "../jobs-list-panel.tsx";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs of the single layout (owner decisions 2026-12-21): the jobs row while something is
 * pending, over the status line (`children`, ending with the Jobs button); the jobs panel rises
 * from the top of the two, the full width of the phone, so the status line and its Jobs button
 * stay in view and the button closes the list again; Escape, a tap elsewhere and the back
 * gesture close it too. No pin, and no outcome cards (the row and the list show the jobs).
 */
export function JobsPanel({ jobs, children }: { readonly jobs: JobsModel; readonly children: ReactNode }) {
  return (
    <JobsListPanel
      jobs={jobs}
      pinned={false}
      closeOnBack
      anchor={
        <div className="flex min-w-0 flex-1 flex-col">
          <JobsBarSlot jobs={jobs} />
          {children}
        </div>
      }
    />
  );
}
