import type { Readable } from "node:stream";
import { API_PREFIX, routes, type UploadFileDto } from "@fdash/contracts";
import { fromPathDto, fromSegmentDto } from "@fdash/core-api/wire";
import {
  type DomainError,
  type EntryName,
  type JobId,
  ok,
  type Result,
  type UploadFileSpec,
} from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toJobDto } from "../mappers.ts";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";

/**
 * Upload jobs (owner decision 2026-12-21, ADR-0029): `POST /jobs/upload` starts one job for the
 * files and folders of one user action; `PUT /jobs/:id/files/:index` streams each file's raw bytes
 * into it, never buffered or parsed as JSON (its own Fastify scope hands the request stream
 * through, like `PUT /fs/upload`). The browser going away mid-file stops the write and fails the
 * job; a repeated request for a received file is answered without writing.
 */
export function registerUploadJobRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  registerRoute(app, context, routes.createUploadJob, async ({ identity, body }) => {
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
  });

  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.sendUploadFile.method,
      url: `${API_PREFIX}${routes.sendUploadFile.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, routes.sendUploadFile);
        if (!prepared.ok) return sendError(reply, prepared.error, context);
        const { identity, params } = prepared.value;
        const body = request.body as Readable | undefined;
        const gone = new AbortController();
        // A browser that goes away mid-file stops the write; the job fails (UPLOAD_INTERRUPTED).
        request.raw.once("close", () => {
          if (!request.raw.complete) gone.abort();
        });
        const result = await useCases.sendUploadFile.execute(
          identity,
          params.id as JobId,
          Number(params.index),
          body ?? emptySource(),
          gone.signal,
        );
        // A received file answered again, or a refused one, leaves the body unread: drain it so the
        // connection is reusable.
        if (body?.readableEnded === false) body.resume();
        if (!result.ok) return sendError(reply, result.error, context);
        return reply
          .code(200)
          .send(routes.sendUploadFile.response.parse({ job: toJobDto({ job: result.value }) }));
      },
    });
  });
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

/** The body of a file without content: an empty file. */
async function* emptySource(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array(0);
}
