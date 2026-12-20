import { z } from "zod";

/**
 * DRAFT for M5: plugin manifest (`manifest.json`). Shapes follow brief section 8.2 and may change
 * when the plugin system is implemented. Unknown top-level fields are rejected unless prefixed with
 * `x-`.
 */

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The id of a VFS provider or operation, unique within its plugin and joined with the plugin id
 * (`<plugin>.<id>`), so it follows the same rule as a plugin id.
 */
const ContributionIdSchema = z.string().regex(PLUGIN_ID_PATTERN);

/** A file extension with its dot, lower case; several parts are allowed (`.tar.gz`). */
const FileExtensionSchema = z.string().regex(/^(?:\.[a-z0-9]+)+$/, "Lower-case extension with dot expected");

/**
 * A key chord in canonical keymap notation: modifiers in the order Ctrl, Alt, Shift, Meta, each at
 * most once, then the key (`Alt+F5`, `Ctrl+Shift+K`). Matched on the physical key. Canonical form
 * makes equal chords equal strings, so "take the recommended key only when it is free" is a plain
 * comparison.
 */
export const KeyChordSchema = z
  .string()
  .regex(
    /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[^+\s]+$/,
    "Expected a key chord such as 'Ctrl+Alt+F5'",
  );

const CommandContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  placements: z.array(z.enum(["contextMenu", "toolbar", "actionDialog", "palette"])).min(1),
  when: z.string().optional(),
  /**
   * Recommended default keys. Only a recommendation: the keymap owns key bindings, the user can
   * remap them, and a chord already bound to another command is not taken (conflict shown).
   */
  keys: z.array(KeyChordSchema).default([]),
});

/** `PK\x03\x04` at offset 0 is `{ "offset": 0, "hex": "504b0304" }`. */
const FileSignatureSchema = z.strictObject({
  offset: z.int().nonnegative().max(65_536),
  hex: z.string().regex(/^(?:[0-9a-f]{2}){1,64}$/, "Lower-case hex bytes expected"),
});

/**
 * Opens matching files as read-only folders (archives browsed like directories). Detection: the
 * extension, confirmed by a signature when any is declared. The provider is implemented in the
 * server entry (`definePlugin({ vfsProviders: { <id>: ... } })`).
 */
const VfsProviderContributionSchema = z.strictObject({
  id: ContributionIdSchema,
  label: z.string().min(1),
  extensions: z.array(FileExtensionSchema).min(1),
  signatures: z.array(FileSignatureSchema).default([]),
});

/**
 * Work the plugin does inside a job worker as a `pluginOperation` plan step (pack, unpack). `form`
 * is the JSON Schema (subset, brief 8.6) of the options the user fills in; the plugin's command
 * builds the plan with the declared outputs.
 */
const OperationContributionSchema = z.strictObject({
  id: ContributionIdSchema,
  title: z.string().min(1),
  /**
   * What each declared output of the operation is: one `file` written exactly (pack), or a
   * `directory` the operation fills below (unpack). The core validates plans with it (a directory
   * output is a merge scope, a file output must not be an input or a root) and confines writes to it.
   */
  output: z.enum(["file", "directory"]),
  form: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Plugin UI is a plain HTML page shown in a sandboxed iframe (brief 8.7). `page` is relative to the
 * plugin folder and served through `CoreClient.pluginAssetUrl`.
 */
const PageSchema = z
  .string()
  .regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9._/-]+\.html$/, "Relative .html path expected");

const ViewerContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  page: PageSchema,
  extensions: z.array(FileExtensionSchema).default([]),
  mimeTypes: z.array(z.string().min(1)).default([]),
  mobile: z.boolean(),
});

const SidePanelContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  page: PageSchema,
  mobile: z.boolean(),
});

const ColumnContributionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  type: z.enum(["text", "number", "date", "badge"]),
});

/** Prefix of extension fields a manifest may carry; fdash ignores them. */
export const MANIFEST_EXTENSION_PREFIX = "x-";

/**
 * The manifest without extension fields. Read manifests with {@link parsePluginManifest}, which
 * drops `x-` fields first; the JSON Schema states the same rule with `patternProperties`, so the
 * schema converts without loss (C2).
 */
export const PluginManifestSchema = z
  .strictObject({
    id: z.string().regex(PLUGIN_ID_PATTERN),
    name: z.string().min(1),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+].*)?$/, "Semantic version expected"),
    sdk: z.string().min(1),
    description: z.string().optional(),
    /** Server code (commands, columns, tasks, VFS providers, operations). UI lives in `viewers` and `sidePanels` pages. */
    entry: z.strictObject({ server: z.string().optional() }),
    activation: z.array(z.string()).default([]),
    permissions: z
      .strictObject({
        fs: z.enum(["none", "read"]).default("none"),
        network: z.array(z.string()).default([]),
      })
      .default({ fs: "none", network: [] }),
    contributes: z
      .strictObject({
        commands: z.array(CommandContributionSchema).default([]),
        columns: z.array(ColumnContributionSchema).default([]),
        vfsProviders: z.array(VfsProviderContributionSchema).default([]),
        operations: z.array(OperationContributionSchema).default([]),
        viewers: z.array(ViewerContributionSchema).default([]),
        sidePanels: z.array(SidePanelContributionSchema).default([]),
        settings: z.record(z.string(), z.json()).optional(),
      })
      .default({ commands: [], columns: [], vfsProviders: [], operations: [], viewers: [], sidePanels: [] }),
  })
  .meta({ patternProperties: { [`^${"x-"}`]: {} } });

/** Validates a manifest as read from `manifest.json`; unknown fields need the `x-` prefix. */
export function parsePluginManifest(raw: unknown): z.ZodSafeParseResult<PluginManifest> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return PluginManifestSchema.safeParse(raw);
  }
  const core = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !key.startsWith(MANIFEST_EXTENSION_PREFIX)),
  );
  return PluginManifestSchema.safeParse(core);
}

export type PluginManifest = z.output<typeof PluginManifestSchema>;
