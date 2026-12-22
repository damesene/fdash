import type { DomainError, Result, UserId } from "@fdash-app/domain";

/**
 * The scope of a plugin key-value entry (ADR-0020): `global` is shared by every user of the
 * instance, `user` belongs to one user.
 */
export type PluginKvScope = { readonly kind: "global" } | { readonly kind: "user"; readonly ownerId: UserId };

/**
 * Key-value data of plugins (brief 10.3 `plugin_kv`), isolated per plugin and scope. Values are
 * JSON values. Only the server writes it (principle 5); plugins reach it through their host imports.
 */
export interface PluginKvStore {
  /** The value, or `undefined` when the key is absent. */
  get(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<unknown, DomainError>>;
  set(
    pluginId: string,
    scope: PluginKvScope,
    key: string,
    value: unknown,
  ): Promise<Result<void, DomainError>>;
  /** Removing an absent key is not an error. */
  delete(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<void, DomainError>>;
  /** Removes every entry of the plugin in every scope (a removal that deletes its data, brief 8.4). */
  deletePlugin(pluginId: string): Promise<Result<void, DomainError>>;
  /** Keys of the scope, sorted, optionally only those starting with `prefix`. */
  list(
    pluginId: string,
    scope: PluginKvScope,
    prefix?: string,
  ): Promise<Result<readonly string[], DomainError>>;
}
