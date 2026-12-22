import type { UploadFileDto } from "@fdash-app/contracts";
import {
  type DomainError,
  type EntryName,
  ok,
  type Result,
  type UploadFileSpec,
  type VfsPath,
} from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toJobDto } from "../mapping/dto-mappers.ts";
import { fromPathDto, fromSegmentDto } from "../wire/path-dto.ts";

/**
 * Starting upload jobs (ADR-0029) and download jobs (ADR-0033). Their bytes travel on stream routes
 * (`sendUploadFile`, `downloadJob`, see `streams/`).
 */
export function transferHandlers({
  core,
}: HandlerContext): Pick<JsonHandlers, "createUploadJob" | "createDownloadJob"> {
  const { useCases } = core;
  return {
    createUploadJob: async ({ identity, body }) => {
      const target = fromPathDto(body.targetDir);
      if (!target.ok) return target;
      const folders: EntryName[][] = [];
      for (const segments of body.folders) {
        const names = namesFromDto(segments);
        if (!names.ok) return names;
        folders.push(names.value);
      }
      const files: UploadFileSpec[] = [];
      for (const file of body.files) {
        const spec = fileFromDto(file);
        if (!spec.ok) return spec;
        files.push(spec.value);
      }
      const outcome = await useCases.createUploadJob.execute(identity, {
        target: target.value,
        files,
        folders,
        conflictPolicy: body.conflictPolicy,
      });
      if (!outcome.ok) return outcome;
      return ok(
        outcome.value.kind === "started"
          ? { outcome: "started" as const, job: toJobDto({ job: outcome.value.job }) }
          : { outcome: "exists" as const, files: [...outcome.value.files] },
      );
    },

    createDownloadJob: async ({ identity, body }) => {
      const sources: VfsPath[] = [];
      for (const dto of body.sources) {
        const path = fromPathDto(dto);
        if (!path.ok) return path;
        sources.push(path.value);
      }
      const job = await useCases.createDownloadJob.execute(identity, {
        sources,
        pluginId: body.pluginId,
        operationId: body.operationId,
      });
      return job.ok ? ok(toJobDto({ job: job.value })) : job;
    },
  };
}

function namesFromDto(segments: readonly UploadFileDto["path"][number][]): Result<EntryName[], DomainError> {
  const names: EntryName[] = [];
  for (const segment of segments) {
    const name = fromSegmentDto(segment);
    if (!name.ok) return name;
    names.push(name.value);
  }
  return ok(names);
}

function fileFromDto(file: UploadFileDto): Result<UploadFileSpec, DomainError> {
  const path = namesFromDto(file.path);
  return path.ok ? ok({ path: path.value, size: file.size }) : path;
}
