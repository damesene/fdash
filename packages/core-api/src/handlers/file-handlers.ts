import { ok, parseProviderId } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toEntryDto, toListingDto, toRootDto } from "../mapping/dto-mappers.ts";
import { pathFromQuery } from "../mapping/path-query.ts";
import { fromPathDto, toPathDto } from "../wire/path-dto.ts";

type FileRoutes = "getRoot" | "listMountProviders" | "openMount" | "listDirectory" | "stat" | "parsePath";

/** Read access to files (M1): the root of a path, mounts, listings and metadata. */
export function fileHandlers({ core }: HandlerContext): Pick<JsonHandlers, FileRoutes> {
  const { useCases } = core;
  return {
    getRoot: async ({ identity, query }) => {
      const path = pathFromQuery(query.path);
      if (!path.ok) return path;
      const root = await useCases.getRoot.execute(identity, path.value);
      return root.ok ? ok(toRootDto(root.value)) : root;
    },

    listMountProviders: async ({ identity, query }) => {
      const source = pathFromQuery(query.source);
      if (!source.ok) return source;
      const found = await useCases.listMountProviders.execute(identity, source.value);
      return found.ok
        ? ok({
            onEnter: found.value.onEnter.map((choice) => ({ id: choice.id, label: choice.label })),
            openAs: found.value.openAs.map((choice) => ({ id: choice.id, label: choice.label })),
          })
        : found;
    },

    openMount: async ({ identity, body }) => {
      const source = fromPathDto(body.source);
      if (!source.ok) return source;
      const providerId = body.providerId === undefined ? undefined : parseProviderId(body.providerId);
      if (providerId !== undefined && !providerId.ok) return providerId;
      const root = await useCases.openMount.execute(identity, source.value, providerId?.value);
      return root.ok ? ok({ root: toRootDto(root.value) }) : root;
    },

    listDirectory: async ({ identity, query }) => {
      const path = pathFromQuery(query.path);
      if (!path.ok) return path;
      const listing = await useCases.listDirectory.execute(identity, path.value, {
        showHidden: query.hidden === "true",
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
        ...(query.filter === undefined ? {} : { filter: query.filter }),
      });
      return listing.ok ? ok(toListingDto(path.value, listing.value)) : listing;
    },

    stat: async ({ identity, query }) => {
      const path = pathFromQuery(query.path);
      if (!path.ok) return path;
      const entry = await useCases.statEntry.execute(identity, path.value);
      return entry.ok ? ok(toEntryDto(entry.value)) : entry;
    },

    // Syntax only: nothing is read, so there is no use case and no access check to make.
    parsePath: ({ query }) => {
      const path = pathFromQuery(query.path);
      return path.ok ? ok({ path: toPathDto(path.value) }) : path;
    },
  };
}
