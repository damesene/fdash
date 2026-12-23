import type { WorkerEvent } from "@fdash-app/application";
import type { WorkerToSupervisor } from "@fdash-app/contracts";
import {
  errorFromDto,
  fromPathDto,
  intendedStepFromDto,
  stepFromDto,
  workerResultFromDto,
} from "@fdash-app/core-api/wire";
import {
  type DomainError,
  type IntendedStep,
  type Job,
  type JobStep,
  ok,
  type Result,
  type StepRef,
} from "@fdash-app/domain";
import { pluginOutputOf } from "./plugin-task-wire.ts";

type Message<T extends WorkerToSupervisor["type"]> = Extract<WorkerToSupervisor, { type: T }>;

/**
 * The job events a worker's step and result messages stand for, decoded from the wire. Pure
 * conversions: the supervised worker keeps the state (partial files, the result flag) around them.
 */
export function stepStartedEvent(message: Message<"stepStarted">): Result<WorkerEvent, DomainError> {
  const current = message.current === undefined ? undefined : fromPathDto(message.current);
  if (current !== undefined && !current.ok) return current;
  return ok({
    type: "stepStarted",
    ref: message.ref as StepRef,
    ...(current === undefined ? {} : { current: current.value }),
  });
}

export function finishedSteps(message: Message<"stepsDone">): Result<JobStep[], DomainError> {
  const steps: JobStep[] = [];
  for (const dto of message.steps) {
    const step = stepFromDto(dto);
    if (!step.ok) return step;
    steps.push(step.value);
  }
  return ok(steps);
}

export function intendedSteps(message: Message<"stepsIntended">): Result<WorkerEvent, DomainError> {
  const steps: IntendedStep[] = [];
  for (const dto of message.steps) {
    const step = intendedStepFromDto(dto);
    if (!step.ok) return step;
    steps.push(step.value);
  }
  return ok({ type: "stepsIntended", batch: message.batch, steps });
}

/** The job's result; a plugin task's invalid output fails the job as the plugin's error. */
export function resultEvent(job: Job, message: Message<"result">): WorkerEvent {
  const output = message.pluginOutput === undefined ? undefined : pluginOutputOf(job, message.pluginOutput);
  if (output !== undefined && !output.ok) return { type: "result", status: "failed", error: output.error };
  return {
    type: "result",
    status: message.status,
    ...(message.result === undefined ? {} : { result: workerResultFromDto(message.result) }),
    ...(message.error === undefined ? {} : { error: errorFromDto(message.error) }),
    ...(output === undefined ? {} : { pluginOutput: output.value }),
  };
}
