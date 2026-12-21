import { CornerPanel, JobsDrawer } from "@fdash/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ClearFinishedButton } from "./clear-finished-button.tsx";
import type { JobsModel } from "./layout-props.ts";

export interface JobsListPanelProps {
  readonly jobs: JobsModel;
  /** What the panel rises from: the jobs row and the status line(s) of the layout. */
  readonly anchor: ReactNode;
  /** Whether a pinned panel stays open (the desktop's "Keep open"); the phone has no pin. */
  readonly pinned: boolean;
  /** Controls after "Clear finished" in the heading row (the desktop's pin). */
  readonly controls?: ReactNode;
  /** The environment's Back closes the open panel first (the phone's back gesture). */
  readonly closeOnBack?: boolean;
}

/**
 * The jobs list of every layout (owner decisions 2026-12-21): the non-modal `CornerPanel` rising
 * from the top of its anchor, so it never covers the status line whose jobs button toggles it,
 * with the "Jobs" heading row ("Clear finished" at its end) that stays put while the jobs below
 * it scroll: the pending jobs first (drafts with Start and X among them), then the finished ones.
 * A chip's label opens it scrolled to its job.
 */
export function JobsListPanel({ jobs, anchor, pinned, controls, closeOnBack = false }: JobsListPanelProps) {
  const { t } = useTranslation();
  return (
    <CornerPanel
      title={t("jobs.panel")}
      open={jobs.open}
      pinned={pinned}
      onClose={() => jobs.run("jobs.toggle")}
      closeOnBack={closeOnBack}
      anchor={anchor}
    >
      <JobsDrawer
        id={jobs.panelId}
        title={t("jobs.title")}
        emptyText={t("jobs.empty")}
        sections={jobs.sections}
        onAction={(jobId, commandId) => jobs.run(commandId, { targetJobId: jobId })}
        {...(jobs.focusJobId === undefined ? {} : { focusId: jobs.focusJobId })}
        headerAction={
          <>
            <ClearFinishedButton jobs={jobs} />
            {controls}
          </>
        }
      />
    </CornerPanel>
  );
}
