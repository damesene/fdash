import { CornerPanel, cn, Icon, IconButton, JobCards, JobsDrawer, JobsIndicator } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { jobsLabels } from "../../job-items.ts";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs in the bottom-right corner of the dual layout (owner decision 2026-12-20): the
 * indicator (count and progress ring), the jobs panel rising from it (pinnable) and the cards of
 * the user's jobs above it. Its parent is positioned, so the cards sit over the panels' corner.
 */
export function JobsCorner({ jobs }: { readonly jobs: JobsModel }) {
  const { t } = useTranslation();
  const labels = jobsLabels(t, jobs.summary);
  const { percent } = jobs.summary;
  const runOn = (jobId: string, commandId: string) => jobs.run(commandId, { targetJobId: jobId });
  return (
    <>
      <JobCards
        label={t("jobs.cards")}
        progressLabel={(label) => t("jobs.progress", { label })}
        cards={jobs.cards}
        {...(jobs.more > 0
          ? { more: { label: t("jobs.more", { count: jobs.more }), onOpen: () => jobs.run("jobs.toggle") } }
          : {})}
        onAction={runOn}
      />
      <CornerPanel
        title={t("jobs.panel")}
        open={jobs.open}
        pinned={jobs.pinned}
        onClose={() => jobs.run("jobs.toggle")}
        anchor={
          <JobsIndicator
            label={labels.label}
            text={labels.text}
            running={jobs.summary.active > 0}
            {...(percent === undefined ? {} : { fraction: percent / 100 })}
            expanded={jobs.open}
            controls={jobs.panelId}
            onClick={() => jobs.run("jobs.toggle")}
          />
        }
      >
        <JobsDrawer
          id={jobs.panelId}
          title={t("jobs.title")}
          emptyText={t("jobs.empty")}
          progressLabel={(label) => t("jobs.progress", { label })}
          items={jobs.items}
          onAction={runOn}
          headerAction={
            <IconButton
              label={t("jobs.pin")}
              variant="ghost"
              aria-pressed={jobs.pinned}
              onClick={() => jobs.run("jobs.togglePin")}
            >
              <Icon name="pin" className={cn(jobs.pinned && "fill-current")} />
            </IconButton>
          }
        />
      </CornerPanel>
    </>
  );
}
