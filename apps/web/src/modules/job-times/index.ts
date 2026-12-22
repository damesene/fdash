/**
 * Job times, the app's half (owner decision 2026-12-21; web-core `modules/job-times` holds the
 * rule): a row of the jobs list says when its job ran, short and relative to now
 * (`Formatters.shortDate`: the time alone today, else the day too). The only file other code may
 * import; `modules/registry.ts` does. See web-core's `modules/job-times/index.ts` for how to remove
 * the module.
 */
import { jobTime } from "@fdash-app/web-core";
import type { WebModule } from "../web-module.ts";

export const JOB_TIMES_WEB_MODULE: WebModule = {
  id: "job-times",
  create: () => ({
    subscribe: () => () => undefined,
    jobDetail: ({ job, formats, now }) => formats.shortDate(jobTime(job), now),
  }),
};
