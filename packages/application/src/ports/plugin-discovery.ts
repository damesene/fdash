import type { DomainError, PluginSource } from "@fdash-app/domain";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";

/**
 * A plugin package found on disk. `location` is an opaque string chosen by the adapter (an OS
 * folder in the Node adapter); the core passes it back to `PluginHostPool` and never shows it.
 */
export type DiscoveredPlugin =
  | {
      readonly kind: "valid";
      readonly source: PluginSource;
      readonly location: string;
      readonly manifest: PluginManifestInfo;
    }
  | {
      /** The package cannot be read: its folder is listed as a failed plugin with the problem. */
      readonly kind: "invalid";
      readonly source: PluginSource;
      readonly location: string;
      /** The folder name, which should be the plugin id. */
      readonly folderId: string;
      /** The version folder of an installed plugin, when known. */
      readonly version?: string;
      readonly problem: DomainError;
    };

/**
 * Finds the plugin packages present at startup (brief 8.3): built-in plugins shipped with fdash and
 * plugins installed by the owner. Reads manifests only; never runs plugin code.
 *
 * Promises:
 * - Every package folder appears exactly once, valid or invalid, in a stable order (built-in
 *   first, then installed, each by id).
 * - An installed plugin has one version folder; when there are several, the newest is used and the
 *   others are ignored (applying staged changes at startup leaves only one).
 * - The manifest's `id` (and for installed plugins its `version`) matches its folder; otherwise
 *   the package is invalid (`VALIDATION_ERROR`).
 * - The server entry named by the manifest exists inside the package folder.
 * - Never fails as a whole: an unreadable plugins folder is logged and yields no plugins.
 */
export interface PluginDiscovery {
  discover(): Promise<readonly DiscoveredPlugin[]>;
}
