import type { WorkerRecordedStep } from "@fdash-app/contracts";
import { recordedStepFromDto } from "@fdash-app/core-api/wire";
import type { RecordedOutcome, StepRef } from "@fdash-app/domain";

/** Adds a page of recorded steps; false when one of them is not valid. */
export function addRecorded(
  steps: Map<StepRef, RecordedOutcome>,
  page: readonly WorkerRecordedStep[],
): boolean {
  for (const dto of page) {
    const step = recordedStepFromDto(dto);
    if (!step.ok) return false;
    steps.set(step.value.ref, step.value);
  }
  return true;
}
