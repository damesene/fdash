import type { JobDto } from "@fdash-app/contracts";
import {
  type CoreClientError,
  chooseQuestion,
  type JobActionKind,
  type QuestionState,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { errorText } from "../errors/error-text.ts";
import { jobName } from "../jobs/job-label-text.ts";
import type { JobCorner } from "../jobs/use-job-corner.ts";
import type { usePlugins } from "../plugins/use-plugins.ts";
import type { StatusMessages } from "./use-status-messages.ts";

/** What the jobs part of the command context is built from. */
export interface JobContextDeps {
  readonly t: TFunction;
  readonly jobs: readonly JobDto[];
  readonly runJobAction: (jobId: string, action: JobActionKind) => Promise<CoreClientError | null>;
  /** The jobs panel and the corner's cards (`useJobCorner`). */
  readonly corner: Pick<JobCorner, "toggle" | "togglePin" | "show" | "dismiss" | "focusedRow" | "openList">;
  /** The status line's message, which `STATUS_COMMANDS` open or dismiss. */
  readonly status: StatusMessages;
  readonly setQuestions: (update: (state: QuestionState) => QuestionState) => void;
  readonly plugins: Pick<ReturnType<typeof usePlugins>, "showReport" | "reviewPlan">;
}

type JobContext = Pick<
  AppContext,
  | "jobs"
  | "toggleJobs"
  | "toggleJobsPin"
  | "showJob"
  | "dismissJobCard"
  | "focusedJobId"
  | "statusMessage"
  | "openStatusMessage"
  | "dismissStatusMessage"
  | "answerJob"
  | "runJobAction"
  | "showJobReport"
  | "reviewJobPlan"
>;

/** The jobs, the jobs panel, the status line and the job questions in the command context. */
export function jobContext(deps: JobContextDeps): JobContext {
  const { t, jobs, corner, status } = deps;
  const find = (jobId: string) => jobs.find((known) => known.id === jobId);
  return {
    jobs,
    toggleJobs: corner.toggle,
    toggleJobsPin: corner.togglePin,
    showJob: corner.show,
    dismissJobCard: corner.dismiss,
    focusedJobId: corner.focusedRow,
    // Commands only ask whether a posted error shows; standing messages are not dismissed.
    statusMessage: status.message([]),
    openStatusMessage: () => {
      corner.openList();
      status.dismiss();
    },
    dismissStatusMessage: status.dismiss,
    answerJob: (jobId) => {
      const job = find(jobId);
      if (job !== undefined) deps.setQuestions((state) => chooseQuestion(state, job));
    },
    runJobAction: (jobId, action) => {
      void deps.runJobAction(jobId, action).then((error) => {
        if (error !== null) status.post(t("jobs.actionFailed", { message: errorText(t, error) }), "error");
      });
    },
    showJobReport: (jobId) => {
      const job = find(jobId);
      if (job !== undefined) deps.plugins.showReport(jobId, jobName(t, job.label));
    },
    reviewJobPlan: (jobId, planId) =>
      void deps.plugins.reviewPlan(planId, find(jobId)?.task?.quiet === true ? jobId : undefined),
  };
}
