import type { Brand } from "./brand.ts";
import { type DomainError, domainError } from "./errors.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Identifier of a plugin, from its manifest: lower-case letters, digits and `-`, starting with a
 * letter or digit, at most 64 characters (`movie-organizer`). Used as a folder name and as the
 * prefix of the plugin's contribution ids, so it never contains `.`, `/` or `:`.
 */
export type PluginId = Brand<string, "PluginId">;

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function parsePluginId(value: string): Result<PluginId, DomainError> {
  return PLUGIN_ID_PATTERN.test(value)
    ? ok(value as PluginId)
    : err(domainError("VALIDATION_ERROR", "Plugin id must match ^[a-z0-9][a-z0-9-]{0,63}$", { value }));
}

/** Where a plugin comes from (brief 8.3): shipped with fdash, or installed by the owner. */
export type PluginSource = "builtin" | "installed";

/**
 * What the core does with a plugin. A staged installation is a pending change, not a status: a new
 * plugin waiting for the next start is listed as `disabled` with its pending install (brief 8.4)
 * and cannot be enabled before it is installed.
 * - `enabled`: its contributions are shown and its host starts on first use.
 * - `disabled`: switched off by the owner; nothing runs, nothing is shown.
 * - `autoDisabled`: switched off by the core after repeated crashes (brief 8.10); the owner can
 *   enable it again.
 * - `failed`: it cannot run on this fdash (invalid package, incompatible SDK, missing capability);
 *   only a new version of the plugin or of fdash fixes it, so it cannot be enabled.
 */
export type PluginStatus = "enabled" | "disabled" | "autoDisabled" | "failed";

export const PLUGIN_STATUSES: readonly PluginStatus[] = ["enabled", "disabled", "autoDisabled", "failed"];

export interface Plugin {
  readonly id: PluginId;
  readonly version: string;
  readonly source: PluginSource;
  readonly status: PluginStatus;
  /** Why the plugin is not `enabled`, for the owner. Absent when enabled. */
  readonly reason?: string;
}

/** Whether the core may start the plugin's code. */
export function isPluginActive(plugin: Plugin): boolean {
  return plugin.status === "enabled";
}

/**
 * Enables a plugin the owner or the core switched off; an enabled plugin stays as it is. A failed
 * plugin cannot be enabled (`CONFLICT` with its reason): the problem is in its package.
 */
export function enablePlugin(plugin: Plugin): Result<Plugin, DomainError> {
  if (plugin.status === "failed") {
    return err(
      domainError(
        "CONFLICT",
        `Plugin '${plugin.id}' cannot run on this fdash: ${plugin.reason ?? "failed"}`,
        {
          pluginId: plugin.id,
          status: plugin.status,
        },
      ),
    );
  }
  return ok({ id: plugin.id, version: plugin.version, source: plugin.source, status: "enabled" });
}

/** Switches a plugin off on the owner's request; a failed plugin keeps its status and reason. */
export function disablePlugin(plugin: Plugin): Plugin {
  if (plugin.status === "failed" || plugin.status === "disabled") return plugin;
  return { ...plugin, status: "disabled", reason: "Disabled by the owner" };
}

/** Switches an enabled plugin off after repeated crashes; any other status is kept. */
export function autoDisablePlugin(plugin: Plugin, reason: string): Plugin {
  return plugin.status === "enabled" ? { ...plugin, status: "autoDisabled", reason } : plugin;
}

/** Marks a plugin as unable to run, whatever its status, for example after a failed handshake. */
export function failPlugin(plugin: Plugin, reason: string): Plugin {
  return { ...plugin, status: "failed", reason };
}
