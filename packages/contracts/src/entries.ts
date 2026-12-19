import { z } from "zod";
import { FileTimeSchema, ProviderIdSchema, RootIdSchema, VfsPathStringSchema } from "./common.ts";

export const RootCapabilitiesSchema = z.object({
  writable: z.boolean(),
  caseSensitive: z.boolean(),
  supportsSymlinks: z.boolean(),
  supportsPosixPermissions: z.boolean(),
});

/** Set for a mounted root: the archive it shows and the provider that opened it. */
export const RootMountSchema = z.object({ source: VfsPathStringSchema, providerId: ProviderIdSchema });

export const RootSchema = z.object({
  id: RootIdSchema,
  label: z.string(),
  capabilities: RootCapabilitiesSchema,
  mount: RootMountSchema.optional(),
});

export const EntrySchema = z.object({
  path: VfsPathStringSchema,
  name: z.string().min(1),
  kind: z.enum(["file", "directory", "symlink", "other"]),
  size: z.int().nonnegative().optional(),
  mtimeMs: FileTimeSchema,
  mode: z.int().nonnegative().optional(),
  isHidden: z.boolean(),
  symlink: z.object({ target: VfsPathStringSchema.optional() }).optional(),
});

export const UnsupportedEntrySchema = z.object({
  displayName: z.string(),
  reason: z.literal("invalidEncoding"),
});

export const DirectoryListingSchema = z.object({
  path: VfsPathStringSchema,
  entries: z.array(EntrySchema),
  unsupported: z.array(UnsupportedEntrySchema),
});

export type RootDto = z.infer<typeof RootSchema>;
export type EntryDto = z.infer<typeof EntrySchema>;
export type DirectoryListingDto = z.infer<typeof DirectoryListingSchema>;
