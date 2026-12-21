import { CornerPanel, cn, Icon, IconButton, JobCards, JobsDrawer } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { JobsBarSlot } from "../jobs-bar-slot.tsx";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs of the dual layout: the jobs bar above the function keys while something is pending
 * (owner decision 2026-12-21, replacing the corner indicator of 2026-12-20), the jobs panel rising
 * from its right end (pinnable; opened by All jobs, a chip's label or the jobs key also while the
 * bar is hidden) and the cards of the user's jobs above it. Its parent is positioned, so the
 * cards sit over the panels' corner.
 */
export function JobsCorner({ jobs }: { readonly jobs: JobsModel }) {
  const { t } = useTranslation();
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
          <div className="min-w-0 flex-1">
            <JobsBarSlot jobs={jobs} />
          </div>
        }
      >
        <JobsDrawer
          id={jobs.panelId}
          title={t("jobs.title")}
          emptyText={t("jobs.empty")}
          progressLabel={(label) => t("jobs.progress", { label })}
          items={jobs.items}
          onAction={runOn}
          {...(jobs.focusJobId === undefined ? {} : { focusId: jobs.focusJobId })}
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
