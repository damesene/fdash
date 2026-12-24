import type { Clock, ConflictAnswer, RootRegistry } from "@fdash-app/application";
import {
  type ConflictPolicy,
  createPlan,
  endedOutcome,
  type IntendedStep,
  type JobId,
  type JobStep,
  type Operation,
  type PlanId,
  type RecordedStep,
  type StepRef,
} from "@fdash-app/domain";
import { executePlan } from "../executor/plan-executor.ts";
import type { ExecutionOutcome, UserQuestion } from "../executor/types.ts";

export interface PlanRun {
  readonly outcome: ExecutionOutcome;
  readonly steps: readonly JobStep[];
  readonly intended: readonly IntendedStep[];
  readonly questions: readonly UserQuestion[];
  readonly warnings: readonly string[];
  /** What a store would answer a resume after this run. */
  readonly recorded: readonly RecordedStep[];
}

export interface PlanRunOptions {
  readonly policy?: ConflictPolicy;
  readonly answers?: readonly ConflictAnswer[];
  readonly recorded?: readonly RecordedStep[];
  readonly verifyChecksum?: boolean;
  /** Whether the user has cancelled the job by now. */
  readonly cancelled?: () => boolean;
  /** Called with each question, while the job waits for its answer. */
  readonly onAsked?: () => Promise<void>;
  /** Called before steps begin; `false` cuts the run off there, as a killed worker would be. */
  readonly onIntended?: (steps: readonly IntendedStep[]) => boolean | undefined;
  /** Called after each reported step; `false` cuts the run off before the report is stored. */
  readonly onEnded?: (step: JobStep) => boolean | undefined;
}

/** Runs a plan on in-memory roots and keeps what it reported, like the store of a real job. */
export async function runPlan(
  env: { readonly roots: RootRegistry; readonly clock: Clock },
  operations: Operation[],
  options: PlanRunOptions = {},
): Promise<PlanRun> {
  const steps: JobStep[] = [];
  const intended: IntendedStep[] = [];
  const questions: UserQuestion[] = [];
  const warnings: string[] = [];
  const recorded = new Map<StepRef, RecordedStep>((options.recorded ?? []).map((step) => [step.ref, step]));
  const answers = [...(options.answers ?? [])];
  let cut = false;
  const outcome = await executePlan({
    jobId: "job-1" as JobId,
    plan: createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations,
      conflictPolicy: options.policy ?? "ask",
    }),
    roots: env.roots,
    recordedSteps: new Map(recorded),
    continues: options.recorded !== undefined,
    signal: {
      get aborted() {
        return cut || options.cancelled?.() === true;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    reporter: {
      progress: () => undefined,
      stepStarted: () => undefined,
      stepDone: (step) => {
        if (cut) return;
        if (options.onEnded?.(step) === false) {
          cut = true;
          return;
        }
        steps.push(step);
        const before = recorded.get(step.ref);
        const outcome = endedOutcome(step, before?.status === "started" ? before.intent : undefined);
        if (outcome !== undefined) recorded.set(step.ref, { ref: step.ref, ...outcome });
      },
      stepsIntended: async (begun) => {
        if (cut) return;
        intended.push(...begun);
        for (const { ref, target, intent } of begun) {
          recorded.set(ref, { ref, status: "started", target, intent });
        }
        if (options.onIntended?.(begun) === false) cut = true;
      },
      ask: async (question) => {
        questions.push(question);
        await options.onAsked?.();
        return answers.shift();
      },
      warn: (message) => warnings.push(message),
    },
    clock: env.clock,
    verifyChecksum: options.verifyChecksum ?? false,
  });
  return { outcome, steps, intended, questions, warnings, recorded: [...recorded.values()] };
}

/** The error code of a failed run. */
export function failureOf(run: PlanRun): string | undefined {
  return run.outcome.status === "failed" ? run.outcome.error.code : undefined;
}
