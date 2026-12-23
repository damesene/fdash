/**
 * Server-only adapters: everything that writes persistent state (SQLite, JSON state files). Only
 * `apps/server` may import this entry (dependency rule `single-writer`, brief principle 5); workers
 * and plugin hosts report through IPC instead.
 */
export { SqliteDatabase } from "./persistence/sqlite/sqlite-database.ts";
export { SqliteJobRepository } from "./persistence/sqlite/sqlite-job-repository.ts";
export { SqlitePluginKvStore } from "./persistence/sqlite/sqlite-plugin-kv-store.ts";
export { MemoryPlanStore, type MemoryPlanStoreOptions } from "./plans/memory-plan-store.ts";
export { JsonPluginSettingsRepository } from "./plugins/json-plugin-settings-repository.ts";
export { JsonPluginStateRepository } from "./plugins/json-plugin-state-repository.ts";
export { FsRenditionCache, type FsRenditionCacheOptions } from "./renditions/fs-rendition-cache.ts";
