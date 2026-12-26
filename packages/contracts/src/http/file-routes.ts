import { z } from "zod";
import { ProviderIdSchema, VfsPathSchema, VfsPathTextSchema } from "../common.ts";
import { DirectoryListingSchema, EntrySchema, ListingCursorSchema, RootSchema } from "../entries.ts";
import { ListingItemSchema, ListingTagSchema } from "./listing-parts.ts";
import type { RouteContract } from "./route.ts";

/** The name filter of a listing: what the user typed, at most 256 characters. */
const ListingFilterSchema = z.string().min(1).max(256);

/** `true` or `false` in a query string (the server maps it to a boolean). */
const BooleanQuerySchema = z.enum(["true", "false"]);

/** Roots, mounts, listings, file content and uploads (part of `routes`). */
export const fileRoutes = {
  listRoots: {
    method: "GET",
    path: "/roots",
    response: z.object({ roots: z.array(RootSchema) }),
    mutating: false,
  },
  /**
   * Providers that can open a file as a folder, best first. `onEnter`: the extension matches (and
   * the signature when declared); Enter opens the file with the first, or opens it normally when
   * empty. `openAs`: only the signature matches (a `.docx` is a zip); offered under "Open as".
   */
  listMountProviders: {
    method: "GET",
    path: "/mounts/providers",
    query: z.object({ source: VfsPathTextSchema }),
    response: z.object({
      onEnter: z.array(z.object({ id: ProviderIdSchema, label: z.string() })),
      openAs: z.array(z.object({ id: ProviderIdSchema, label: z.string() })),
    }),
    mutating: false,
  },
  /**
   * Opens a file as a folder (Enter on an archive). Without `providerId` the best match is used.
   * The mount stays open while a tab reports it in `mounts.inUse`. Errors: `UNSUPPORTED` when no
   * provider can open it, `NOT_FOUND`, `PLUGIN_ERROR`.
   */
  openMount: {
    method: "POST",
    path: "/mounts",
    body: z.object({ source: VfsPathSchema, providerId: ProviderIdSchema.optional() }),
    response: z.object({ root: RootSchema }),
    mutating: true,
  },
  /**
   * The root a path is in, also a mount (opened on demand, e.g. for a tab restored after a restart).
   * `path` is the text form of any path in it.
   */
  getRoot: {
    method: "GET",
    path: "/root",
    query: z.object({ path: VfsPathTextSchema }),
    response: RootSchema,
    mutating: false,
  },
  /**
   * One page of a folder. `filter` (API 2.3.0, type to filter) keeps only entries whose display
   * name matches it (domain `matchesNameFilter`: case and diacritics ignored, a substring, or with
   * spaces word starts in order), applied before paging.
   */
  listDirectory: {
    method: "GET",
    path: "/fs/list",
    query: z.object({
      path: VfsPathTextSchema,
      hidden: BooleanQuerySchema.optional(),
      cursor: ListingCursorSchema.optional(),
      limit: z
        .string()
        .regex(/^[1-9][0-9]{0,5}$/)
        .optional(),
      filter: ListingFilterSchema.optional(),
    }),
    response: DirectoryListingSchema,
    mutating: false,
  },
  /**
   * A whole folder as a stream of JSON lines (ADR-0057, API 6.4.0): `start`, its entries in parts as they are read, and
   * `end`; an answer that ends without `end`, `same` or `error` was cut. Whoever closes it ends the reading. With the
   * `tag` of an earlier answer in `known` the parts come only when something changed, else `same`.
   */
  listDirectoryParts: {
    method: "GET",
    path: "/fs/list/parts",
    query: z.object({
      path: VfsPathTextSchema,
      hidden: BooleanQuerySchema.optional(),
      known: ListingTagSchema.optional(),
    }),
    response: null,
    items: ListingItemSchema,
    mutating: false,
    streaming: "response",
  },
  stat: {
    method: "GET",
    path: "/fs/stat",
    query: z.object({ path: VfsPathTextSchema }),
    response: EntrySchema,
    mutating: false,
  },
  /**
   * The structured form of a path text, without looking at the filesystem: the app opens a typed
   * path or a loaded address that does not exist (it then shows the folder's "does not exist"
   * error). `VALIDATION_ERROR` or `INVALID_NAME` when the text is not a valid path.
   */
  parsePath: {
    method: "GET",
    path: "/fs/parse",
    query: z.object({ path: VfsPathTextSchema }),
    response: z.object({ path: VfsPathSchema }),
    mutating: false,
  },
  /** Streams file content; the response is raw bytes, not JSON. Supports `Range`. */
  content: {
    method: "GET",
    path: "/fs/content",
    query: z.object({
      path: VfsPathTextSchema,
      disposition: z.enum(["inline", "attachment"]).optional(),
    }),
    response: null,
    mutating: false,
    streaming: "response",
  },
  /** Streamed upload; the body is raw bytes. */
  upload: {
    method: "PUT",
    path: "/fs/upload",
    query: z.object({
      dir: VfsPathTextSchema,
      /** The new file's name: one segment in canonical text form (`encodeSegment`), sent through `encodeQuery`. */
      name: z.string().min(1).max(16_384),
      conflict: z.enum(["fail", "overwrite", "rename"]).optional(),
    }),
    response: EntrySchema,
    mutating: true,
    streaming: "request",
  },
} as const satisfies Record<string, RouteContract>;
