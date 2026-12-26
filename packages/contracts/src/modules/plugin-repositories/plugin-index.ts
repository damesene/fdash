import { z } from "zod";
import {
  CapabilityNameSchema,
  PLUGIN_ID_PATTERN,
  PluginApiRangeSchema,
  PluginVersionSchema,
} from "../../plugins/manifest.ts";

/**
 * The index of a plugin repository (ADR-0047): one JSON file that says which plugins there are, in which
 * versions, and where their packages lie. Unknown fields are ignored. The file is read part by part
 * ({@link PluginIndexFileSchema}, then each plugin, then each version), so one broken entry is left out and
 * named while the others stay.
 */

/** The format this build reads. */
export const PLUGIN_INDEX_FORMAT_VERSION = 1;

/** Limits of an index: its bytes, its plugins and the versions of one plugin. */
export const MAX_PLUGIN_INDEX_BYTES = 1024 * 1024;
export const MAX_INDEX_PLUGINS = 500;
export const MAX_INDEX_VERSIONS = 200;

/** A page a browser can open. */
const WebLinkSchema = z
  .string()
  .max(2000)
  .regex(/^https?:\/\/[^\s]+$/);
/** A version without build metadata, which has no order. */
const IndexVersionNumberSchema = PluginVersionSchema.regex(/^[^+]*$/).max(100);
const NameSchema = z.string().min(1).max(200);
const DescriptionSchema = z.string().max(2000);

/** A package: where it lies and what fdash compares while it downloads. */
export const IndexPackageSchema = z.object({
  url: WebLinkSchema,
  size: z.int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** A version that is never offered; whoever has it sees why. */
export const WithdrawnIndexVersionSchema = z.object({
  version: IndexVersionNumberSchema,
  withdrawn: z.string().min(1).max(1000),
});

export const OfferedIndexVersionSchema = z.object({
  version: IndexVersionNumberSchema,
  /** When it was released, as the index says (ISO 8601, UTC). */
  published: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/)
    .optional(),
  /** `api` and `capabilities.requires` of the manifest: all fdash needs to know whether it fits. */
  api: PluginApiRangeSchema,
  requires: z.array(CapabilityNameSchema).max(100).optional(),
  /** Its release notes. */
  notes: WebLinkSchema.optional(),
  package: IndexPackageSchema,
});

export const IndexVersionSchema = z.union([WithdrawnIndexVersionSchema, OfferedIndexVersionSchema]);

/** A plugin whose versions are not read yet. */
export const PluginIndexEntrySchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  name: NameSchema,
  description: DescriptionSchema.optional(),
  versions: z.array(z.unknown()).max(MAX_INDEX_VERSIONS),
});

/** The file, whose plugins are not read yet. */
export const PluginIndexFileSchema = z.object({
  /** Looked at first, so an index of a later format gets a message of its own. */
  formatVersion: z.literal(PLUGIN_INDEX_FORMAT_VERSION),
  name: NameSchema,
  homepage: WebLinkSchema.optional(),
  plugins: z.array(z.unknown()).max(MAX_INDEX_PLUGINS),
});

export const IndexedPluginSchema = z.object({
  id: PluginIndexEntrySchema.shape.id,
  name: NameSchema,
  description: DescriptionSchema.optional(),
  /** The newest first. */
  versions: z.array(IndexVersionSchema).max(MAX_INDEX_VERSIONS),
});

/** An index that was read and checked, as it is kept and crosses between processes. */
export const PluginIndexSchema = z.object({
  name: NameSchema,
  homepage: WebLinkSchema.optional(),
  plugins: z.array(IndexedPluginSchema).max(MAX_INDEX_PLUGINS),
  /** What was left out because it was broken, as short texts for the owner. */
  skipped: z.array(z.string().max(300)).max(100),
});
