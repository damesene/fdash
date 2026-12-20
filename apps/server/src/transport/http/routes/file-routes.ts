import { Readable } from "node:stream";
import { API_PREFIX, routes } from "@fdash/contracts";
import { type DomainError, displayName, domainError, err, ok, type Result, VfsPath } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS, contentDisposition, inlineContentType } from "../content-headers.ts";
import { parseRange } from "../http-range.ts";
import { toEntryDto, toListingDto, toRootDto } from "../mappers.ts";
import { type HttpContext, prepareRequest, registerRoute, sendError } from "../register-route.ts";

/** The text form of a path from a query string (`media:/a%2Fb`), as a `VfsPath`. */
function pathFromQuery(text: string): Result<VfsPath, DomainError> {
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

  registerRoute(app, context, routes.listDirectory, async ({ identity, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const listing = await useCases.listDirectory.execute(identity, path.value, {
      showHidden: query.hidden === "true",
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
    });
    return listing.ok ? ok(toListingDto(path.value, listing.value)) : listing;
  });

  registerRoute(app, context, routes.stat, async ({ identity, query }) => {
    const path = pathFromQuery(query.path);
    if (!path.ok) return path;
    const entry = await useCases.statEntry.execute(identity, path.value);
    return entry.ok ? ok(toEntryDto(entry.value)) : entry;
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
      const { entry, data, range, requestedName } = content.value;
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
      // The source opens the file only when read, so a HEAD request touches no content.
      return request.method === "HEAD"
        ? reply.send()
        : reply.send(Readable.from(data, { objectMode: false }));
    },
  });
}
