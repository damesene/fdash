import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import { failure, job, jobIds, template } from "./job-maker.ts";
import type { DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";
import { plan } from "./plan-maker.ts";
import { recordedStep } from "./step-calls.ts";

const isCaseSensitive = (key: domain.RootKey) => key !== "backup";

/** Jobs: their labels, their states, drafts, templates and retries. */
export function jobCalls(many: Many): Calls[] {
  return [
    domainCalls(
      "planLabel",
      many("labels", (maker) => plan(maker)),
      domain.planLabel,
    ),
    domainCalls(
      "createPlanJob",
      many("plan jobs", (maker) => [plan(maker), maker.maybe(() => job(maker).label) ?? null] as const),
      ([value, label]) =>
        domain.createPlanJob({ ...jobIds, plan: value, ...(label === null ? {} : { label }) }),
    ),
    domainCalls("createDraftJob", many("drafts", clipboard), ([mode, sources]) =>
      domain.createDraftJob({ ...jobIds, mode, sources, isCaseSensitive }),
    ),
    domainCalls(
      "addToDraft",
      many("additions", (maker) => [likely(maker, "draft"), maker.paths(3)] as const),
      ([value, sources]) => domain.addToDraft(value, sources, isCaseSensitive),
    ),
    domainCalls(
      "consumeDraft",
      many("starts", (maker) => [likely(maker, "draft"), plan(maker)] as const),
      ([value, started]) => domain.consumeDraft(value, started, 2_000),
    ),
    domainCalls("transitionJob", many("transitions", transition), ([value, to, failed]) =>
      domain.transitionJob(value, to, { now: 2_000, ...(failed ? { error: failure } : {}) }),
    ),
    domainCalls("jobStatuses", domain.JOB_STATUSES, (status) => ({
      next: domain.JOB_TRANSITIONS[status],
      terminal: domain.isTerminal(status),
      active: domain.isActive(status),
    })),
    domainCalls(
      "createTemplateDraftJob",
      many("templates", (maker) => [template(maker), maker.maybe(() => "acme.unpack") ?? null] as const),
      ([{ kind: _kind, ...input }, commandId]) =>
        domain.createTemplateDraftJob({ ...jobIds, ...input, ...(commandId === null ? {} : { commandId }) }),
    ),
    domainCalls(
      "materializeTemplate",
      many("materialized", (maker) => [template(maker), maker.path()] as const),
      ([value, target]) => domain.materializeTemplate(value, "plan-3" as domain.PlanId, target),
    ),
    ...retryCalls(many),
  ];
}

const clipboard = (maker: DomainMaker) =>
  [maker.random.pick(["copy", "cut"] as const), maker.paths(4)] as const;

/** A job that has the status more often than any other. */
const likely = (maker: DomainMaker, status: domain.JobStatus) =>
  maker.random.chance(0.7) ? job(maker, status) : job(maker);

function transition(maker: DomainMaker): readonly [domain.Job, domain.JobStatus, boolean] {
  const value = job(maker);
  const next = domain.JOB_TRANSITIONS[value.status];
  const allowed = next.length > 0 && maker.random.chance(0.8);
  return [value, maker.random.pick(allowed ? next : domain.JOB_STATUSES), maker.random.chance(0.8)];
}

type Carried = readonly [domain.Plan, readonly number[], readonly domain.RecordedStep[]];

function carried(maker: DomainMaker): Carried {
  const failed = plan(maker);
  const steps = maker.list(4, () => recordedStep(maker, failed.operations.length));
  return [failed, maker.list(2, () => maker.random.below(3)), steps];
}

const isBegun = (step: domain.RecordedStep): step is domain.BegunStep => step.status === "started";

function retryCalls(many: Many): Calls[] {
  return [
    domainCalls(
      "checkRetryable",
      many("retryable", (maker) => likely(maker, "failed")),
      domain.checkRetryable,
    ),
    domainCalls(
      "buildRetryPlan",
      many("retries", (maker) => [plan(maker), maker.list(3, () => maker.random.below(3))] as const),
      ([value, done]) => domain.buildRetryPlan(value, "plan-4" as domain.PlanId, new Set(done)),
    ),
    domainCalls("carriedSteps", many("carried", carried, 4), ([value, done, steps]) =>
      domain.carriedSteps(value, new Set(done), steps.filter(isBegun)),
    ),
    domainCalls(
      "markRetried",
      many("retried", (maker) => likely(maker, "failed")),
      (value) => domain.markRetried(value, "job-2" as domain.JobId),
    ),
  ];
}
