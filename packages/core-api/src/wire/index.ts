/**
 * Domain to wire codecs (paths, plans, job labels, progress, questions, results, errors): the one
 * mapping between domain values and contract DTOs, shared by every boundary that crosses it (the
 * core API, worker IPC, stored jobs). The Node adapters and the job runtime import only this entry.
 */
export {
  errorFromDto,
  errorToDto,
  progressFromDto,
  progressToDto,
  questionFromDto,
  questionToDto,
  resultToDto,
  stepFromDto,
  stepToDto,
  workerResultFromDto,
} from "./job-event-dto.ts";
export { labelFromDto, labelToDto } from "./job-label-dto.ts";
export { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";
export {
  operationFromDto,
  operationToDto,
  pathsFromDto,
  planFromDto,
  planToDto,
  type WriteFileContents,
} from "./plan-dto.ts";
export {
  intendedStepFromDto,
  intendedStepToDto,
  recordedStepFromDto,
  recordedStepToDto,
} from "./step-record-dto.ts";
