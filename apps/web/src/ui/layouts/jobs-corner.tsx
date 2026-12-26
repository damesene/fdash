import { cn, Icon, IconButton, JobCards } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { JobsBarSlot } from "./jobs-bar-slot.tsx";
import { JobsListPanel } from "./jobs-list-panel.tsx";
import type { JobsModel } from "./layout-props.ts";

/**
 * The jobs in a window for a mouse (owner decisions 2026-12-21): the jobs row across its width while
 * something is pending or just finished, over the status lines (`children`); the jobs panel rises
 * from the top of the two (the row's top, else the status lines'), so it never covers a status
 * line (pinnable, with "Clear finished"; opened by All jobs, a chip's label or the jobs key); the
 * cards of the outcomes that need the user (failures, plugin reports and plans) sit above. Its
 * parent is positioned, so the cards sit over the panels' corner.
 */
export function JobsCorner({ jobs, children }: { readonly jobs: JobsModel; readonly children: ReactNode }) {
  const { t } = useTranslation();
  // A job action's id is the command it runs on its job.
  const runOn = (jobId: string, actionId: string) => jobs.run(actionId, { targetJobId: jobId });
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
      <JobsListPanel
        jobs={jobs}
        pinned={jobs.pinned}
        anchor={
          <div className="flex min-w-0 flex-1 flex-col">
            <JobsBarSlot jobs={jobs} />
            {children}
          </div>
        }
        controls={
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
    </>
  );
}
