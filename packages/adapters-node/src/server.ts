/**
 * Server-only adapters: everything that writes persistent state (SQLite, JSON state files), and the
 * configuration and the log with their libraries (yaml, pino), which would otherwise be loaded by
 * every worker and plugin host. Only `apps/server` may import this entry (dependency rule
 * `single-writer`, brief principle 5); workers and plugin hosts report through IPC instead.
 */
export {
  type ConfigError,
  type ConfigResult,
  type ConfigSource,
  loadConfig,
  parseCompactRoots,
  toInstanceConfig,
} from "./config/load-config.ts";
export { SqliteDatabase } from "./persistence/sqlite/sqlite-database.ts";
export { SqliteJobRepository } from "./persistence/sqlite/sqlite-job-repository.ts";
export { SqlitePluginKvStore } from "./persistence/sqlite/sqlite-plugin-kv-store.ts";
export { MemoryPlanStore, type MemoryPlanStoreOptions } from "./plans/memory-plan-store.ts";
export { JsonPluginSettingsRepository } from "./plugins/json-plugin-settings-repository.ts";
export { JsonPluginStateRepository } from "./plugins/json-plugin-state-repository.ts";
export { FsRenditionCache, type FsRenditionCacheOptions } from "./renditions/fs-rendition-cache.ts";
export { JsonUserDataStore } from "./storage/json-user-data-store.ts";
export { JsonUserSettingsRepository } from "./storage/json-user-settings-repository.ts";
export {
  defineVersionedFormat,
  type Migration,
  type StoredFormatError,
  type StoredFormatResult,
  type VersionedFormat,
} from "./storage/versioned-format.ts";
export { type LogLevel, PinoLogger } from "./system/pino-logger.ts";
