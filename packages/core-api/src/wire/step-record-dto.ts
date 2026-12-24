import type { WorkerIntendedStep, WorkerRecordedStep } from "@fdash-app/contracts";
import {
  type DomainError,
  type IntendedStep,
  ok,
  type RecordedStep,
  type Result,
  type StepIntent,
  type StepRef,
} from "@fdash-app/domain";
import { fromPathDto, toPathDto } from "./path-dto.ts";

/**
 * What a job records about its steps for a resume (brief 7.4), between domain and wire form: the
 * worker announces steps before it begins them, and gets back what earlier attempts recorded.
 */
export function intendedStepToDto(step: IntendedStep): WorkerIntendedStep {
  return {
    operationIndex: step.operationIndex,
    ref: step.ref,
    source: toPathDto(step.source),
    target: toPathDto(step.target),
    intent: step.intent,
  };
}

export function intendedStepFromDto(dto: WorkerIntendedStep): Result<IntendedStep, DomainError> {
  const source = fromPathDto(dto.source);
  if (!source.ok) return source;
  const target = fromPathDto(dto.target);
  if (!target.ok) return target;
  return ok({
    operationIndex: dto.operationIndex,
    ref: dto.ref as StepRef,
    source: source.value,
    target: target.value,
    intent: intentFromDto(dto.intent),
  });
}

export function recordedStepToDto(step: RecordedStep): WorkerRecordedStep {
  const { ref, status } = step;
  if (status === "skipped") return { ref, status };
  if (status === "started") return { ref, status, target: toPathDto(step.target), intent: step.intent };
  return {
    ref,
    status,
    ...(step.target === undefined ? {} : { target: toPathDto(step.target) }),
    ...(step.intent === undefined ? {} : { intent: step.intent }),
  };
}

export function recordedStepFromDto(dto: WorkerRecordedStep): Result<RecordedStep, DomainError> {
  const ref = dto.ref as StepRef;
  if (dto.status === "skipped") return ok({ ref, status: dto.status });
  const target = dto.target === undefined ? undefined : fromPathDto(dto.target);
  if (target?.ok === false) return target;
  const intent = dto.intent === undefined ? {} : { intent: intentFromDto(dto.intent) };
  if (dto.status === "started") {
    const started = fromPathDto(dto.target);
    return started.ok
      ? ok({ ref, status: dto.status, target: started.value, intent: intentFromDto(dto.intent) })
      : started;
  }
  return ok({
    ref,
    status: dto.status,
    ...(target === undefined ? {} : { target: target.value }),
    ...intent,
  });
}

/** Without the keys zod leaves `undefined` (`exactOptionalPropertyTypes`). */
function intentFromDto({ source, lookalike, emptied, copied, weak }: WorkerRecordedIntent): StepIntent {
  return {
    source: {
      kind: source.kind,
      ...(source.size === undefined ? {} : { size: source.size }),
      mtimeMs: source.mtimeMs,
      ...(source.identity === undefined ? {} : { identity: source.identity }),
      ...(source.born === undefined ? {} : { born: source.born }),
      ...(source.bornUncertain === undefined ? {} : { bornUncertain: source.bornUncertain }),
    },
    ...(lookalike === undefined ? {} : { lookalike }),
    ...(emptied === undefined ? {} : { emptied }),
    ...(copied === undefined ? {} : { copied }),
    ...(weak === undefined ? {} : { weak }),
  };
}

type WorkerRecordedIntent = WorkerIntendedStep["intent"];
