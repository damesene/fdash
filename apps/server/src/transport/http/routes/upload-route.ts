import type { Readable } from "node:stream";
import { API_PREFIX, IDEMPOTENCY_KEY_HEADER, IDEMPOTENCY_KEY_PATTERN, routes } from "@fdash/contracts";
import { type DomainError, decodeSegment, domainError, type Entry, type Result } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toEntryDto } from "../mappers.ts";
import { type HttpContext, prepareRequest, sendError } from "../register-route.ts";
import { pathFromQuery } from "./file-routes.ts";

/**
 * `PUT /fs/upload` (F-19): the body is the file's raw bytes, streamed into the root and never
 * buffered or parsed as JSON. The route lives in its own Fastify scope, whose body parser hands
 * the request stream through. An idempotency key makes a repeated upload return the first result
 * without writing again (ADR-0017).
 */
export function registerUploadRoute(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    scope.route({
      method: routes.upload.method,
      url: `${API_PREFIX}${routes.upload.path}`,
      handler: async (request, reply) => {
        const prepared = await prepareRequest(request, context, routes.upload);
        if (!prepared.ok) return sendError(reply, prepared.error, context);
        const { identity, query } = prepared.value;
        const dir = pathFromQuery(query.dir);
        if (!dir.ok) return sendError(reply, dir.error, context);
        const name = decodeSegment(query.name);
        if (!name.ok) return sendError(reply, name.error, context);
        const body = request.body as Readable | undefined;
        const abort = new AbortController();
        // A client that goes away mid-upload stops the write; its temporary file is removed.
        request.raw.once("close", () => {
          if (!request.raw.complete) abort.abort();
        });
        const upload = async (): Promise<Result<Entry, DomainError>> =>
          useCases.uploadFile.execute(identity, {
            dir: dir.value,
            name: name.value,
            data: body ?? emptySource(),
            conflict: query.conflict ?? "fail",
            signal: abort.signal,
          });
        const key = request.headers[IDEMPOTENCY_KEY_HEADER];
        let result: Result<Entry, DomainError>;
        if (key === undefined) {
          result = await upload();
        } else if (typeof key !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
          return sendError(reply, domainError("VALIDATION_ERROR", "Invalid idempotency key"), context);
        } else {
          const scopeKey = `${identity.id} ${routes.upload.method} ${routes.upload.path}`;
          const remembered = await runRemembered((attempt) =>
            context.idempotency.run(scopeKey, key, JSON.stringify(query), async () => {
              attempt.ran = true;
              const written = await upload();
              // Only a finished upload is remembered (P-7). A failed one changed nothing (its
              // temporary file is gone), and its cause may be this attempt's own (a dropped body, a
              // full disk), so a retry with the same key must write again instead of replaying it.
              if (!written.ok) throw new FailedUpload(written.error);
              return written;
            }),
          );
          result = remembered.result;
          // A replayed answer leaves the repeated body unread; drain it so the connection is reusable.
          if (!remembered.ran) body?.resume();
        }
        if (!result.ok) return sendError(reply, result.error, context);
        return reply.code(200).send(routes.upload.response.parse(toEntryDto(result.value)));
      },
    });
  });
}

/** A failed upload, thrown through the idempotency cache so it is not remembered. */
class FailedUpload extends Error {
  readonly error: DomainError;
  constructor(error: DomainError) {
    super(error.message);
    this.error = error;
  }
}

/** Attempts before a request that keeps meeting other requests' failures gives up. */
const MAX_UPLOAD_ATTEMPTS = 3;

/**
 * Runs `attempt` through the idempotency cache until this request has an outcome: a remembered
 * success (its own or an earlier request's) or a failure of its own. A request that waited for an
 * earlier one with the same key and saw it fail tries again with its own body. `ran` tells whether
 * this request's body was consumed.
 */
async function runRemembered(
  attempt: (state: { ran: boolean }) => Promise<Result<unknown, DomainError>>,
): Promise<{ readonly result: Result<Entry, DomainError>; readonly ran: boolean }> {
  let failure = domainError("CONFLICT", "The upload was retried too often at the same time");
  for (let index = 0; index < MAX_UPLOAD_ATTEMPTS; index += 1) {
    const state = { ran: false };
    try {
      const outcome = await attempt(state);
      return { result: (outcome.ok ? outcome.value : outcome) as Result<Entry, DomainError>, ran: state.ran };
    } catch (error) {
      if (!(error instanceof FailedUpload)) throw error;
      if (state.ran) return { result: { ok: false, error: error.error }, ran: true };
      failure = error.error;
    }
  }
  return { result: { ok: false, error: failure }, ran: false };
}

/** The body of an upload without content: an empty file. */
async function* emptySource(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array(0);
}
