import { JobsDrawer, ProgressStrip, Sheet } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { jobsLabels } from "../../job-items.ts";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs of the single layout (owner decision 2026-12-20): a thin progress strip above the
 * action bar while jobs run, and the jobs as a bottom sheet, opened by tapping the strip (or with
 * "Jobs" in the More menu when nothing runs).
 */
export function JobsStrip({ jobs }: { readonly jobs: JobsModel }) {
  const { t } = useTranslation();
  const labels = jobsLabels(t, jobs.summary);
  const { percent } = jobs.summary;
  return (
    <>
      {jobs.summary.active > 0 ? (
        <ProgressStrip
          label={labels.label}
          text={labels.stripText}
          {...(percent === undefined ? {} : { fraction: percent / 100 })}
          onOpen={() => jobs.run("jobs.toggle")}
        />
      ) : null}
      {jobs.open ? (
        <Sheet title={t("jobs.title")} onClose={() => jobs.run("jobs.toggle")}>
          <JobsDrawer
            id={jobs.panelId}
            title={t("jobs.title")}
            emptyText={t("jobs.empty")}
            progressLabel={(label) => t("jobs.progress", { label })}
            items={jobs.items}
            onAction={(jobId, commandId) => jobs.run(commandId, { targetJobId: jobId })}
            showHeading={false}
            className="px-0"
          />
        </Sheet>
      ) : null}
    </>
  );
}
