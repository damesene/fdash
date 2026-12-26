import { StatusBand, StatusLineEnd } from "@fdash-app/ui-kit";
import type { TFunction } from "i18next";
import { JobsCorner } from "./layouts/jobs-corner.tsx";
import type { JobsModel, StatusModel } from "./layouts/layout-props.ts";
import { JobsLineButton, statusLineMessages } from "./layouts/status-line-slot.tsx";

/** The bottom of a window with one tab: its messages over the page, and a line of their own once its plugin started jobs. */
export function DetachedJobs({
  t,
  jobs,
  isEmpty,
  status,
}: {
  readonly t: TFunction;
  readonly jobs: JobsModel;
  /** No job belongs to the window. */
  readonly isEmpty: boolean;
  readonly status: StatusModel;
}) {
  const messages = statusLineMessages(t, status, { replacesCount: false, dismiss: true });
  if (isEmpty) return <StatusBand messages={messages} className="fixed inset-x-0 bottom-0 z-50" />;
  return (
    <div className="relative flex min-w-0 shrink-0 flex-col">
      <JobsCorner jobs={jobs}>
        <div className="flex min-w-0 items-stretch bg-statusbar-bg">
          <StatusBand messages={messages} className="flex-1" />
          <StatusLineEnd>
            <JobsLineButton jobs={jobs} label={jobs.all.long} />
          </StatusLineEnd>
        </div>
      </JobsCorner>
    </div>
  );
}
