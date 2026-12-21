import { JobsBar } from "@fdash/ui-kit";
import type { JobsModel } from "./layout-props.ts";

/**
 * The jobs bar of every layout (owner decision 2026-12-21) while something is pending: its chips'
 * buttons run their commands on their job (`targetJobId`), All jobs toggles the jobs list.
 */
export function JobsBarSlot({ jobs }: { readonly jobs: JobsModel }) {
  if (jobs.bar === null) return null;
  return (
    <JobsBar
      label={jobs.bar.label}
      items={jobs.bar.items}
      all={jobs.bar.all}
      onAction={(jobId, commandId) => jobs.run(commandId, { targetJobId: jobId })}
      onAll={() => jobs.run("jobs.toggle")}
    />
  );
}
