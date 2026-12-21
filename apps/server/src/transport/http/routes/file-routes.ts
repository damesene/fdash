import { Readable } from "node:stream";
import { fromPathDto, toPathDto } from "@fdash/adapters-node";
import { ByteSourceError } from "@fdash/application";
import { API_PREFIX, routes } from "@fdash/contracts";
import {
  type DomainError,
  displayName,
  domainError,
  err,
  ok,
  parseProviderId,
  type Result,
  VfsPath,
} from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS, contentDisposition, inlineContentType } from "../content-headers.ts";
import { parseRange } from "../http-range.ts";
import { toEntryDto, toListingDto, toRootDto } from "../mappers.ts";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";

/** The text form of a path from a query string (`/media/a%2Fb`), as a `VfsPath`. */
export function pathFromQuery(text: string): Result<VfsPath, DomainError> {
  const parsed = VfsPath.parseText(text);
  return parsed.ok ? parsed : err(domainError("VALIDATION_ERROR", "Invalid path", { path: text }));
}

/** Read access to files (M1): the root of a path, listings, metadata and content. */
export function registerFileRoutes(app: FastifyInstance, context: HttpContext): void {
  const useCases = context.core.useCases;

  registerRoute(app, context, routes.getRoot, async ({ identity, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const root = await useCases.getRoot.execute(identity, path.value);
    return root.ok ? ok(toRootDto(root.value)) : root;
  });

  registerRoute(app, context, routes.listMountProviders, async ({ identity, query }) => {
    const source = pathFromQuery(query.source);
    if (!source.ok) return source;
    const found = await useCases.listMountProviders.execute(identity, source.value);
    return found.ok
      ? ok({
          onEnter: found.value.onEnter.map((choice) => ({ id: choice.id, label: choice.label })),
          openAs: found.value.openAs.map((choice) => ({ id: choice.id, label: choice.label })),
        })
      : found;
  });

  registerRoute(app, context, routes.openMount, async ({ identity, body }) => {
    const source = fromPathDto(body.source);
    if (!source.ok) return source;
    const providerId = body.providerId === undefined ? undefined : parseProviderId(body.providerId);
    if (providerId !== undefined && !providerId.ok) return providerId;
    const root = await useCases.openMount.execute(identity, source.value, providerId?.value);
    return root.ok ? ok({ root: toRootDto(root.value) }) : root;
  });

  registerRoute(app, context, routes.listDirectory, async ({ identity, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const listing = await useCases.listDirectory.execute(identity, path.value, {
      showHidden: query.hidden === "true",
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
      ...(query.filter === undefined ? {} : { filter: query.filter }),
    });
    return listing.ok ? ok(toListingDto(path.value, listing.value)) : listing;
  });

  registerRoute(app, context, routes.stat, async ({ identity, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const entry = await useCases.statEntry.execute(identity, path.value);
    return entry.ok ? ok(toEntryDto(entry.value)) : entry;
  });

  // Syntax only: nothing is read, so there is no use case and no access check to make.
  registerRoute(app, context, routes.parsePath, ({ query }) => {
    const path = pathFromQuery(query.path);
    return path.ok ? ok({ path: toPathDto(path.value) }) : path;
  });

  // File content is streamed, so this route is registered by hand; request validation and the
  // identity come from the same contract as every other route.
  // HEAD is its own route: Fastify's automatic HEAD would read the whole file and discard it (M1-08).
  app.route({
    method: ["GET", "HEAD"],
    url: `${API_PREFIX}${routes.content.path}`,
    exposeHeadRoute: false,
    handler: async (request, reply) => {
      const prepared = await prepareRequest(request, context, routes.content);
      if (!prepared.ok) return sendError(reply, prepared.error, context);
      const { identity, query } = prepared.value;
      const path = pathFromQuery(query.path);
      if (!path.ok) return sendError(reply, path.error, context);
      const rangeHeader = request.headers.range;
      let unsatisfiableSize: number | undefined;
      const content = await useCases.readContent.execute(identity, path.value, (size) => {
        const range = parseRange(rangeHeader, size);
        if (range === "unsatisfiable") {
          unsatisfiableSize = size;
          return err(domainError("VALIDATION_ERROR", "Range not satisfiable"));
        }
        return ok(range);
      });
      if (unsatisfiableSize !== undefined) {
        return reply
          .code(416)
          .headers({
            ...CONTENT_SECURITY_HEADERS,
            "accept-ranges": "bytes",
            "content-range": `bytes */${unsatisfiableSize}`,
          })
          .send();
      }
      if (!content.ok) return sendError(reply, content.error, context);
      const { entry, range, requestedName } = content.value;
      // GET pulls the first chunk before any header is set: the file is opened and verified then,
      // and a failure (replaced, gone) is still answered as a normal error (M1 recheck).
      let body: Readable | undefined;
      if (request.method !== "HEAD") {
        const started = await startStream(content.value.data);
        if (!started.ok) return sendError(reply, started.error, context);
        body = started.value;
      }
      // The name the user asked for: a link downloads under its own name.
      const name = displayName(requestedName);
      const disposition = query.disposition ?? "attachment";
      reply.headers({
        ...CONTENT_SECURITY_HEADERS,
        "content-type": disposition === "inline" ? inlineContentType(name) : "application/octet-stream",
        "content-disposition": contentDisposition(disposition, name),
        "accept-ranges": "bytes",
        "last-modified": new Date(entry.mtimeMs).toUTCString(),
        "cache-control": "private, no-cache",
        "content-length": String(range === undefined ? entry.size : range.end - range.start),
      });
      if (range !== undefined) {
        reply.code(206).header("content-range", `bytes ${range.start}-${range.end - 1}/${entry.size}`);
      }
      // A failure after this point (the file shrank) aborts the response; the client sees a short body.
      return body === undefined ? reply.send() : reply.send(body);
    },
  });
}

/** Reads the first chunk of `source`, then streams it and the rest; a failure before that is a value. */
async function startStream(source: AsyncIterable<Uint8Array>): Promise<Result<Readable, DomainError>> {
  const iterator = source[Symbol.asyncIterator]();
  let first: IteratorResult<Uint8Array>;
  try {
    first = await iterator.next();
  } catch (error) {
    if (error instanceof ByteSourceError) return err(error.error);
    throw error;
  }
  async function* all(): AsyncGenerator<Uint8Array> {
    if (first.done === true) return;
    yield first.value;
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) return;
      yield next.value;
    }
  }
  const stream = Readable.from(all(), { objectMode: false });
  // A response destroyed early must release the provider's file handle.
  stream.once("close", () => {
    // Closing can fail (the handle is already gone); that must never become an unhandled rejection.
    iterator.return?.().catch(() => undefined);
  });
  return ok(stream);
}
