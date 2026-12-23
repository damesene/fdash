import { Button, CornerPanel, JobsDrawer } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { JobsModel } from "./layout-props.ts";

export interface JobsListPanelProps {
  readonly jobs: JobsModel;
  /** What the panel rises from: the jobs row and the status line(s) of the layout. */
  readonly anchor: ReactNode;
  /** Whether a pinned panel stays open (the desktop's "Keep open"); the phone has no pin. */
  readonly pinned: boolean;
  /** Controls at the end of the heading row, after the modules' (the desktop's pin). */
  readonly controls?: ReactNode;
  /** The environment's Back closes the open panel first (the phone's back gesture). */
  readonly closeOnBack?: boolean;
}

/**
 * The jobs list of every layout (owner decisions 2026-12-21): the non-modal `CornerPanel` rising
 * from the top of its anchor, so it never covers the status line whose jobs button toggles it,
 * with the "Jobs" heading row (the modules' controls at its end) that stays put while the jobs below
 * it scroll: the pending jobs first (drafts with Start and X among them), then the finished ones.
 * A chip's label opens it scrolled to its job.
 */
export function JobsListPanel({ jobs, anchor, pinned, controls, closeOnBack = false }: JobsListPanelProps) {
  const { t } = useTranslation();
  return (
    <CornerPanel
      label={t("jobs.panel")}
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
        onAction={(jobId, actionId) => jobs.run(actionId, { targetJobId: jobId })}
        {...(jobs.focusJobId === undefined ? {} : { focusId: jobs.focusJobId })}
        onFocusRow={jobs.onFocusRow}
        headerAction={
          <>
            {jobs.restartScheduled === true ? (
              <Button
                size="sm"
                aria-description={t("jobs.restartScheduled")}
                onClick={() => jobs.run("restart.cancel")}
              >
                {t("commands.restart.cancel")}
              </Button>
            ) : null}
            {jobs.headingEnd}
            {controls}
          </>
        }
      />
    </CornerPanel>
  );
}
