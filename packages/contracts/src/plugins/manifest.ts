import { z } from "zod";

/**
 * DRAFT for M5: plugin manifest (`manifest.json`). Shapes follow brief section 8.2 and may change
 * when the plugin system is implemented. Unknown top-level fields are rejected unless prefixed with
 * `x-`.
 */

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

const CommandContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  placements: z.array(z.enum(["contextMenu", "toolbar", "actionDialog", "palette"])).min(1),
  when: z.string().optional(),
});

const ColumnContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  type: z.enum(["text", "number", "date", "badge"]),
});

const ManifestCoreSchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  name: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+].*)?$/, "Semantic version expected"),
  sdk: z.string().min(1),
  description: z.string().optional(),
  entry: z.strictObject({ server: z.string().optional(), web: z.string().optional() }),
  activation: z.array(z.string()).default([]),
  permissions: z
    .strictObject({
      fs: z.enum(["none", "read"]).default("none"),
      network: z.array(z.string()).default([]),
    })
    .prefault({}),
  contributes: z
    .strictObject({
      commands: z.array(CommandContributionSchema).default([]),
      columns: z.array(ColumnContributionSchema).default([]),
      settings: z.record(z.string(), z.unknown()).optional(),
    })
    .prefault({}),
});

const KNOWN_KEYS = new Set(Object.keys(ManifestCoreSchema.shape));

export const PluginManifestSchema = ManifestCoreSchema.catchall(z.unknown()).superRefine((manifest, ctx) => {
  for (const key of Object.keys(manifest)) {
    if (!KNOWN_KEYS.has(key) && !key.startsWith("x-")) {
      ctx.addIssue({ code: "custom", message: `Unknown manifest field '${key}' (use an 'x-' prefix)` });
    }
  }
});

export type PluginManifest = z.output<typeof PluginManifestSchema>;
