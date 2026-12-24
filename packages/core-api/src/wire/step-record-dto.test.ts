import { WorkerIntendedStepSchema, WorkerRecordedStepSchema } from "@fdash-app/contracts";
import { type IntendedStep, type RecordedStep, stepRef, unwrap, VfsPath } from "@fdash-app/domain";
import { expect, it } from "vitest";
import {
  intendedStepFromDto,
  intendedStepToDto,
  recordedStepFromDto,
  recordedStepToDto,
} from "./step-record-dto.ts";

it("carries everything recorded of a step between the server and a worker", () => {
  const [source, target] = ["/media/a", "/other/a"].map((path) => unwrap(VfsPath.parseText(path)));
  if (source === undefined || target === undefined) throw new Error("no paths");
  const step: IntendedStep = {
    operationIndex: 2,
    ref: stepRef(2, []),
    source,
    target,
    intent: {
      source: { kind: "file", size: 3, mtimeMs: 5, identity: "local:1:2", born: "7", bornUncertain: true },
      lookalike: true,
      emptied: true,
      copied: true,
      weak: true,
    },
  };
  const sent = WorkerIntendedStepSchema.parse(intendedStepToDto(step));
  expect(unwrap(intendedStepFromDto(sent))).toEqual(step);

  const recorded: RecordedStep = { ref: step.ref, status: "started", target, intent: step.intent };
  const read = WorkerRecordedStepSchema.parse(recordedStepToDto(recorded));
  expect(unwrap(recordedStepFromDto(read))).toEqual(recorded);
});
