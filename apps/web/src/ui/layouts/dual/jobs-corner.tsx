import { CornerPanel, cn, Icon, IconButton, JobCards, JobsDrawer } from "@fdash/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ClearFinishedButton } from "../clear-finished-button.tsx";
import { JobsBarSlot } from "../jobs-bar-slot.tsx";
import type { JobsModel } from "../layout-props.ts";

/**
 * The jobs of the dual layout (owner decisions 2026-12-21): the jobs row across both panels while
 * something is pending or just finished, over the status lines (`children`); the jobs panel rises
 * from the top of the two (the row's top, else the status lines'), so it never covers a status
 * line (pinnable, with "Clear finished"; opened by All jobs, a chip's label or the jobs key); the
 * cards of the outcomes that need the user (failures, plugin reports and plans) sit above. Its
 * parent is positioned, so the cards sit over the panels' corner.
 */
export function JobsCorner({ jobs, children }: { readonly jobs: JobsModel; readonly children: ReactNode }) {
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
          <div className="flex min-w-0 flex-1 flex-col">
            <JobsBarSlot jobs={jobs} />
            {children}
          </div>
        }
      >
        <JobsDrawer
          id={jobs.panelId}
          title={t("jobs.title")}
          emptyText={t("jobs.empty")}
          sections={jobs.sections}
          onAction={runOn}
          {...(jobs.focusJobId === undefined ? {} : { focusId: jobs.focusJobId })}
          headerAction={
            <>
              <ClearFinishedButton jobs={jobs} />
              <IconButton
                label={t("jobs.pin")}
                variant="ghost"
                aria-pressed={jobs.pinned}
                onClick={() => jobs.run("jobs.togglePin")}
              >
                <Icon name="pin" className={cn(jobs.pinned && "fill-current")} />
              </IconButton>
            </>
          }
        />
      </CornerPanel>
    </>
  );
}
