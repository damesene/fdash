import type { DomainError, Result } from "@fdash/domain";

/** Key-value data of plugins, isolated per plugin. Values are JSON-serialisable. Draft for M5. */
export interface PluginKvStore {
  /** The value, or `undefined` when the key is absent. */
  get(pluginId: string, key: string): Promise<Result<unknown, DomainError>>;
  set(pluginId: string, key: string, value: unknown): Promise<Result<void, DomainError>>;
  delete(pluginId: string, key: string): Promise<Result<void, DomainError>>;
}
