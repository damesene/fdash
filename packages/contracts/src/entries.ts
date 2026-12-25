import { z } from "zod";
import { FileTimeSchema, VfsPathSchema } from "./common.ts";

/**
 * Which names a root can store (G45): `posix` refuses only `/`; `windows` also `< > : " \\ | ? *`,
 * control characters, device names (`CON`, `LPT1`, ...) and a trailing dot or space.
 * `maxLength` counts UTF-8 bytes on `posix`, UTF-16 code units on `windows`.
 */
export const NameRulesSchema = z.object({
  charset: z.enum(["posix", "windows"]),
  requiresUtf8: z.boolean(),
  maxLength: z.int().positive(),
});

export const RootCapabilitiesSchema = z.object({
  writable: z.boolean(),
  caseSensitive: z.boolean(),
  supportsSymlinks: z.boolean(),
  supportsPosixPermissions: z.boolean(),
  /** API 5.6.0. Absent: the root stores every valid name (a mount). */
  nameRules: NameRulesSchema.optional(),
});

/**
 * A configured root or a mount (an archive opened as a folder). `path` is its root directory:
 * `path.mount` is set for a mount, and `path.mount.source` chains outwards, so the client builds
 * breadcrumbs through the source files without parsing text.
 */
export const RootSchema = z.object({
  path: VfsPathSchema,
  label: z.string(),
  /**
   * The name the owner of a drive gave its volume (the desktop app): it describes the root and is never part
   * of its label. Absent: none.
   */
  volumeName: z.string().min(1).optional(),
  capabilities: RootCapabilitiesSchema,
});

export const EntrySchema = z.object({
  path: VfsPathSchema,
  /**
   * The name for display: Unicode as is, bytes that are not valid UTF-8 as `\xNN`. Never parse it;
   * the name itself is the last segment of `path`.
   */
  displayName: z.string().min(1),
  kind: z.enum(["file", "directory", "symlink", "other"]),
  size: z.int().nonnegative().optional(),
  mtimeMs: FileTimeSchema,
  mode: z.int().nonnegative().optional(),
  isHidden: z.boolean(),
  symlink: z.object({ target: VfsPathSchema.optional() }).optional(),
  /** Direct children of a directory (hidden ones included); absent when the server did not count. */
  childCount: z.int().nonnegative().optional(),
});

/**
 * One page of a directory listing: `{ entries, complete, cursor? }`. v1 always returns everything
 * with `complete: true`; clients already request the next page with `cursor` while `complete` is
 * false, so paged listings of huge folders need no contract change.
 */
/** Where a paged directory listing goes on; opaque to clients (v1 never sends one). */
export const ListingCursorSchema = z.string().min(1).max(4096);

export const DirectoryListingSchema = z.object({
  path: VfsPathSchema,
  entries: z.array(EntrySchema),
  complete: z.boolean(),
  cursor: ListingCursorSchema.optional(),
});

export type RootDto = z.infer<typeof RootSchema>;
export type EntryDto = z.infer<typeof EntrySchema>;
export type DirectoryListingDto = z.infer<typeof DirectoryListingSchema>;
