import { z } from "zod";
import { TimestampSchema } from "../../common.ts";
import { PLUGIN_ID_PATTERN, PluginVersionSchema } from "../../plugins/manifest.ts";
import { RepositoryProblemSchema } from "./repository-protocol.ts";

/**
 * Plugin repositories as the API answers them (API 6.2, ADR-0047). A list from the start; today it holds the
 * standard repository of fdash alone.
 */

const RepositoryIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

/** Why a version does not run on this fdash. */
export const PluginMisfitSchema = z.discriminatedUnion("kind", [
  /** It needs another version of the plugin API: `needs` is its range, `has` what this fdash runs. */
  z.object({ kind: z.literal("api"), needs: z.string(), has: z.array(z.string()) }),
  /** It cannot work without capabilities this fdash does not offer. */
  z.object({ kind: z.literal("capabilities"), missing: z.array(z.string()).min(1) }),
]);

export const RepositoryPluginVersionSchema = z.object({
  version: z.string().min(1),
  /** Its number has a pre-release part (`1.3.0-beta.1`). */
  prerelease: z.boolean(),
  /** When it was released, as the index says (ISO 8601). */
  published: z.string().optional(),
  /** A page with its release notes. */
  notes: z.string().optional(),
  /** Bytes of its package; absent for a withdrawn version. */
  size: z.int().positive().optional(),
  /** Set when it cannot be installed here. */
  misfit: PluginMisfitSchema.optional(),
  /** Set when it was withdrawn, with the reason. It cannot be installed. */
  withdrawn: z.string().optional(),
});

export const RepositoryPluginSchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  name: z.string().min(1),
  description: z.string().optional(),
  /** The newest stable version that fits; absent when there is none. */
  offered: z.string().optional(),
  /** What an installed plugin of this repository can be updated to; absent when there is nothing newer. */
  update: z.string().optional(),
  /** The newest first. */
  versions: z.array(RepositoryPluginVersionSchema),
});

export const PluginRepositorySchema = z.object({
  id: RepositoryIdSchema,
  /** The name in its index; the link while none was read. */
  name: z.string().min(1),
  /** The link of its index. */
  url: z.string().min(1),
  homepage: z.string().optional(),
  /** The one of fdash. */
  standard: z.boolean(),
  /** When the index shown here was read or confirmed last; absent when none was read yet. */
  readAt: TimestampSchema.optional(),
  /** Why the last attempt to read it failed. The index shown is then an older one. */
  problem: RepositoryProblemSchema.optional(),
  plugins: z.array(RepositoryPluginSchema),
  /** Entries of the index that were left out because they are broken. */
  skipped: z.array(z.string()),
});

export const ListPluginRepositoriesResponseSchema = z.object({
  repositories: z.array(PluginRepositorySchema),
});

/** `:id` of the routes of one repository. */
export const PluginRepositoryParams = z.object({ id: RepositoryIdSchema });

/** `POST /plugin-repositories/:id/refresh`. */
export const RefreshPluginRepositoryRequestSchema = z.object({
  /** `ifOld` keeps an index that was read within the last hour; `now` asks the repository in any case. */
  when: z.enum(["ifOld", "now"]),
});

/** `POST /plugin-repositories/:id/packages`: which version to download. */
export const DownloadPluginRequestSchema = z.object({
  pluginId: z.string().regex(PLUGIN_ID_PATTERN),
  version: PluginVersionSchema,
});

export type RepositoryProblemDto = z.infer<typeof RepositoryProblemSchema>;
export type PluginMisfitDto = z.infer<typeof PluginMisfitSchema>;
export type RepositoryPluginVersionDto = z.infer<typeof RepositoryPluginVersionSchema>;
export type RepositoryPluginDto = z.infer<typeof RepositoryPluginSchema>;
export type PluginRepositoryDto = z.infer<typeof PluginRepositorySchema>;
