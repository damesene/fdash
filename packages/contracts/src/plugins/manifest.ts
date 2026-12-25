import { z } from "zod";
import { ContributionsSchema, PLUGIN_ID_PATTERN, pluginFile } from "./manifest-contributions.ts";

/**
 * The plugin manifest (`manifest.json`, brief 8.2). Unknown top-level fields are rejected unless
 * prefixed with `x-`. `manifestVersion` names the format: a later fdash reads older versions, and a
 * manifest of a newer version than this build knows is refused with a clear message.
 *
 * What a schema cannot say (contribution id prefixes, duplicates, a supported API range, the entry
 * matching the runtime) is checked by the core after parsing (`checkManifest` in the application).
 */

export { KeyChordSchema, PLUGIN_ID_PATTERN } from "./manifest-contributions.ts";
export { type FormSchema, FormSchemaSchema } from "./manifest-forms.ts";

/** The manifest format this build reads and writes. */
export const PLUGIN_MANIFEST_VERSION = 1;

const VERSION = String.raw`(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-[0-9A-Za-z.-]+)?`;
const COMPARATOR = String.raw`(?:\^|~|>=|<=|>|<|=)?${VERSION}`;
const RANGE_SET = String.raw`(?:\*|${COMPARATOR}(?: +${COMPARATOR})*)`;

/**
 * The supported subset of npm ranges for `api` (`^0.1.0`, `>=0.1.0 <0.3.0`, `^0.1.0 || ^1.0.0`).
 * Same grammar as `satisfiesRange` in the domain.
 */
export const PluginApiRangeSchema = z
  .string()
  .regex(
    new RegExp(`^${RANGE_SET}(?: *\\|\\| *${RANGE_SET})*$`),
    "Expected a version range such as '^0.1.0'",
  );

export const PluginVersionSchema = z
  .string()
  .regex(new RegExp(`^${VERSION}(?:\\+[0-9A-Za-z.-]+)?$`), "Semantic version expected");

/** A capability name (ADR-0020): `kv.user`, `vfs.provider`. Unknown names count as missing. */
const CapabilityNameSchema = z.string().regex(/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)*$/);

/**
 * When the core starts the plugin's host: on the first call of a command, column or VFS provider.
 * Calls are what activate a plugin; events name them so the owner sees what wakes the plugin.
 */
const ActivationEventSchema = z
  .string()
  .regex(
    /^on(?:Command|Column|VfsProvider|Rendition):[a-z0-9][a-z0-9.-]{0,127}$/,
    "Expected an event such as 'onCommand:<id>'",
  );

/** Prefix of extension fields a manifest may carry; fdash ignores them. */
export const MANIFEST_EXTENSION_PREFIX = "x-";

/**
 * The manifest without extension fields. Read manifests with {@link parsePluginManifest}, which
 * drops `x-` fields first; the JSON Schema states the same rule with `patternProperties`, so the
 * schema converts without loss (C2).
 */
export const PluginManifestSchema = z
  .strictObject({
    manifestVersion: z.literal(PLUGIN_MANIFEST_VERSION).default(PLUGIN_MANIFEST_VERSION),
    id: z.string().regex(PLUGIN_ID_PATTERN),
    name: z.string().min(1),
    version: PluginVersionSchema,
    /** The versions of the plugin API the plugin works with, as a range (ADR-0020). An SDK has a version of its own. */
    api: PluginApiRangeSchema,
    description: z.string().optional(),
    /**
     * Server code (commands, columns, tasks, VFS providers, operations): an ES module (`js`) or a
     * WebAssembly component (`wasm`, OQ-6), relative to the plugin folder. UI lives in pages.
     */
    entry: z
      .strictObject({
        server: pluginFile("js|mjs|wasm", "server entry").optional(),
        runtime: z.enum(["js", "wasm"]).default("js"),
      })
      .default({ runtime: "js" }),
    /**
     * Host capabilities (ADR-0020) the plugin cannot work without (`requires`) and uses when
     * present (`uses`). Checked before any plugin code runs, and again in the handshake.
     */
    capabilities: z
      .strictObject({
        requires: z.array(CapabilityNameSchema).default([]),
        uses: z.array(CapabilityNameSchema).default([]),
      })
      .default({ requires: [], uses: [] }),
    activation: z.array(ActivationEventSchema).default([]),
    permissions: z
      .strictObject({
        fs: z.enum(["none", "read"]).default("none"),
        /** Host names server code may reach through `t.http` (brief 8.8). */
        network: z.array(z.string().regex(/^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/)).default([]),
      })
      .default({ fs: "none", network: [] }),
    contributes: ContributionsSchema,
  })
  .meta({ patternProperties: { [`^${"x-"}`]: {} } });

/**
 * Validates a manifest as read from `manifest.json`; unknown fields need the `x-` prefix. Readers
 * check {@link newerManifestVersion} and {@link renamedManifestField} first, so a manifest of another format gets a
 * clear message.
 */
export function parsePluginManifest(raw: unknown): z.ZodSafeParseResult<PluginManifest> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return PluginManifestSchema.safeParse(raw);
  }
  const core = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !key.startsWith(MANIFEST_EXTENSION_PREFIX)),
  );
  return PluginManifestSchema.safeParse(core);
}

/** The `manifestVersion` of a manifest newer than this build reads, or `undefined`. */
export function newerManifestVersion(raw: unknown): number | undefined {
  if (typeof raw !== "object" || raw === null || !("manifestVersion" in raw)) return undefined;
  const version = raw.manifestVersion;
  return typeof version === "number" && version > PLUGIN_MANIFEST_VERSION ? version : undefined;
}

/** What to say about a manifest with the former name of a field, or `undefined`. */
export function renamedManifestField(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null || !Object.hasOwn(raw, "sdk")) return undefined;
  return "sdk: this field is now 'api', the range of plugin API versions the plugin works with";
}

export type PluginManifest = z.output<typeof PluginManifestSchema>;
