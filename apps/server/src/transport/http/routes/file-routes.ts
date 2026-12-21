import { fromPathDto, toPathDto } from "@fdash/adapters-node";
import { API_PREFIX, routes } from "@fdash/contracts";
import { type DomainError, domainError, err, ok, parseProviderId, type Result, VfsPath } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { CONTENT_SECURITY_HEADERS } from "../content-headers.ts";
import { sendContent } from "../content-response.ts";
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
      return sendContent(
        request,
        reply,
        context,
        (pick) => useCases.readContent.execute(identity, path.value, pick),
        {
          disposition: query.disposition ?? "attachment",
          headers: CONTENT_SECURITY_HEADERS,
          cacheControl: "private, no-cache",
        },
      );
    },
  });
}
