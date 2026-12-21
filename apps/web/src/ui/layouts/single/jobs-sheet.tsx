import { JobsDrawer, Sheet } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { ClearFinishedButton } from "../clear-finished-button.tsx";
import { JobsBarSlot } from "../jobs-bar-slot.tsx";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs of the single layout: the jobs bar above the action bar while something is pending
 * (owner decision 2026-12-21, replacing the progress strip of 2026-12-20), and the jobs as a bottom
 * sheet, opened by its All jobs button or a chip's label (scrolled to that job): the pending jobs
 * first (drafts with Start and X among them), then the finished ones, and "Clear finished".
 */
export function JobsSheet({ jobs }: { readonly jobs: JobsModel }) {
  const { t } = useTranslation();
  return (
    <>
      <JobsBarSlot jobs={jobs} />
      {jobs.open ? (
        <Sheet title={t("jobs.title")} onClose={() => jobs.run("jobs.toggle")}>
          <JobsDrawer
            id={jobs.panelId}
            title={t("jobs.title")}
            emptyText={t("jobs.empty")}
            sections={jobs.sections}
            onAction={(jobId, commandId) => jobs.run(commandId, { targetJobId: jobId })}
            showHeading={false}
            headerAction={<ClearFinishedButton jobs={jobs} />}
            className="px-0"
            {...(jobs.focusJobId === undefined ? {} : { focusId: jobs.focusJobId })}
          />
        </Sheet>
      ) : null}
    </>
  );
}
