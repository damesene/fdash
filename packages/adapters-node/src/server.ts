/**
 * Server-only adapters: everything that writes persistent state (SQLite, JSON state files). Only
 * `apps/server` may import this entry (dependency rule `single-writer`, brief principle 5); workers
 * and plugin hosts report through IPC instead.
 */
export { SqliteDatabase } from "./persistence/sqlite/sqlite-database.ts";
