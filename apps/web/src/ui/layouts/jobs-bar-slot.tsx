import { JobsBar } from "@fdash-app/ui-kit";
import type { JobsModel } from "./layout-props.ts";

/**
 * The jobs row of every layout (owner decisions 2026-12-21) while something is pending: its
 * chips' buttons run their commands on their job (`targetJobId`).
 */
export function JobsBarSlot({ jobs }: { readonly jobs: JobsModel }) {
  if (jobs.bar === null) return null;
  return (
    <JobsBar
      label={jobs.bar.label}
      items={jobs.bar.items}
      onAction={(jobId, actionId) => jobs.run(actionId, { targetJobId: jobId })}
    />
  );
}
