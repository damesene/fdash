/**
 * "Clear finished" (owner decision 2026-12-21): removes the done and cancelled jobs from the
 * user's job history on the server; failed and interrupted jobs stay, they carry Retry.
 */
import type { JobDto } from "@fdash-app/contracts";
import type { BrowseCommand } from "../../commands/browse-context.ts";

/** Whether "Clear finished" removes the job: done or cancelled. */
export function canClear(job: JobDto): boolean {
  return job.status === "succeeded" || job.status === "cancelled";
}

/** What the command needs from the app's half of the module. */
export interface ClearFinishedControls {
  /** The user's jobs as the app knows them now. */
  readonly jobs: () => readonly JobDto[];
  /** Asks the core to remove the done and cancelled jobs. */
  readonly clear: () => void;
}

/** The module's command (`commands` of `CLEAR_FINISHED_MODULE`), enabled while a job can go. */
export function clearFinishedCommands(controls: ClearFinishedControls): readonly BrowseCommand[] {
  return [
    {
      id: "jobs.clearFinished",
      titleKey: "commands.jobs.clearFinished",
      icon: "clearFinished",
      isEnabled: () => controls.jobs().some(canClear),
      run: () => controls.clear(),
    },
  ];
}
