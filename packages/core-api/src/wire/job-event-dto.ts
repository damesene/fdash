import type { JobQuestion } from "@fdash-app/application";
import type {
  ErrorBody,
  JobProgressSchema,
  JobQuestionSchema,
  JobResultSchema,
  WorkerStep,
} from "@fdash-app/contracts";
import {
  type DomainError,
  domainError,
  isDomainErrorCode,
  type JobProgress,
  type JobResult,
  type JobStep,
  ok,
  type Result,
  type StepRef,
} from "@fdash-app/domain";
import type { z } from "zod";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";

type ProgressDto = z.infer<typeof JobProgressSchema>;
type QuestionDto = z.infer<typeof JobQuestionSchema>;
type ResultDto = z.infer<typeof JobResultSchema>;

/**
 * Job progress, questions, steps, results and errors between domain and wire form: the worker sends them,
 * the WorkerPool reads them, the HTTP and WebSocket transports send them to the browser.
 */
export function progressToDto(progress: JobProgress): ProgressDto {
  const { currentItem, ...rest } = progress;
  return currentItem === undefined ? rest : { ...rest, currentItem: toPathDto(currentItem) };
}

export function progressFromDto(dto: ProgressDto): Result<JobProgress, DomainError> {
  const progress: JobProgress = {
    phase: dto.phase,
    bytesDone: dto.bytesDone,
    itemsDone: dto.itemsDone,
    ...(dto.bytesTotal === undefined ? {} : { bytesTotal: dto.bytesTotal }),
    ...(dto.itemsTotal === undefined ? {} : { itemsTotal: dto.itemsTotal }),
  };
  if (dto.currentItem === undefined) return ok(progress);
  const item = fromPathDto(dto.currentItem);
  return item.ok ? ok({ ...progress, currentItem: item.value }) : item;
}

export function questionToDto(question: JobQuestion): QuestionDto {
  if (question.kind === "choice")
    return { ...question, choices: question.choices.map((choice) => ({ ...choice })) };
  if (question.kind === "invalidName") {
    return {
      ...question,
      source: toPathDto(question.source),
      target: toPathDto(question.target),
      suggestedName: toSegmentDto(question.suggestedName),
    };
  }
  return { ...question, source: toPathDto(question.source), target: toPathDto(question.target) };
}

export function questionFromDto(dto: QuestionDto): Result<JobQuestion, DomainError> {
  if (dto.kind === "choice") {
    return ok({
      questionId: dto.questionId,
      kind: "choice",
      title: dto.title,
      message: dto.message,
      choices: dto.choices.map((choice) => ({ id: choice.id, label: choice.label })),
      ...(dto.defaultChoice === undefined ? {} : { defaultChoice: dto.defaultChoice }),
    });
  }
  const source = fromPathDto(dto.source);
  if (!source.ok) return source;
  const target = fromPathDto(dto.target);
  if (!target.ok) return target;
  if (dto.kind === "invalidName") {
    const suggestedName = fromSegmentDto(dto.suggestedName);
    if (!suggestedName.ok) return suggestedName;
    return ok({
      questionId: dto.questionId,
      kind: dto.kind,
      source: source.value,
      target: target.value,
      problem: dto.problem,
      suggestedName: suggestedName.value,
    });
  }
  return ok({
    questionId: dto.questionId,
    kind: dto.kind,
    source: source.value,
    target: target.value,
    ...(dto.sourceSize === undefined ? {} : { sourceSize: dto.sourceSize }),
    ...(dto.targetSize === undefined ? {} : { targetSize: dto.targetSize }),
    ...(dto.sourceMtimeMs === undefined ? {} : { sourceMtimeMs: dto.sourceMtimeMs }),
    ...(dto.targetMtimeMs === undefined ? {} : { targetMtimeMs: dto.targetMtimeMs }),
  });
}

export function stepToDto(step: JobStep): WorkerStep {
  return {
    seq: step.seq,
    operationIndex: step.operationIndex,
    ref: step.ref,
    status: step.status,
    bytes: step.bytes,
    ...(step.source === undefined ? {} : { source: toPathDto(step.source) }),
    ...(step.target === undefined ? {} : { target: toPathDto(step.target) }),
    ...(step.errorCode === undefined ? {} : { errorCode: step.errorCode }),
  };
}

export function stepFromDto(dto: WorkerStep): Result<JobStep, DomainError> {
  const source = dto.source === undefined ? undefined : fromPathDto(dto.source);
  if (source !== undefined && !source.ok) return source;
  const target = dto.target === undefined ? undefined : fromPathDto(dto.target);
  if (target !== undefined && !target.ok) return target;
  return ok({
    seq: dto.seq,
    operationIndex: dto.operationIndex,
    ref: dto.ref as StepRef,
    status: dto.status,
    bytes: dto.bytes,
    ...(source === undefined ? {} : { source: source.value }),
    ...(target === undefined ? {} : { target: target.value }),
    ...(dto.errorCode === undefined || !isDomainErrorCode(dto.errorCode) ? {} : { errorCode: dto.errorCode }),
  });
}

/** Details pass as plain JSON; anything that does not survive JSON is dropped. */
export function errorToDto(error: DomainError): ErrorBody {
  return error.details === undefined
    ? { code: error.code, message: error.message }
    : {
        code: error.code,
        message: error.message,
        details: JSON.parse(JSON.stringify(error.details)) as Record<string, unknown>,
      };
}

export function errorFromDto(dto: ErrorBody): DomainError {
  return domainError(isDomainErrorCode(dto.code) ? dto.code : "IO_ERROR", dto.message, dto.details);
}

export function resultToDto(result: JobResult): ResultDto {
  return {
    ...(result.planId === undefined ? {} : { planId: result.planId }),
    ...(result.itemsSkipped === undefined ? {} : { itemsSkipped: result.itemsSkipped }),
    ...(result.warnings === undefined ? {} : { warnings: [...result.warnings] }),
    ...(result.report === undefined ? {} : { report: { ...result.report } }),
  };
}

/**
 * The result a job worker reports. A `planId` and a report are not taken: the server stores what a
 * plugin task returned itself, so a worker cannot point a job at a plan.
 */
export function workerResultFromDto(dto: ResultDto): JobResult {
  return {
    ...(dto.itemsSkipped === undefined ? {} : { itemsSkipped: dto.itemsSkipped }),
    ...(dto.warnings === undefined ? {} : { warnings: dto.warnings }),
  };
}
