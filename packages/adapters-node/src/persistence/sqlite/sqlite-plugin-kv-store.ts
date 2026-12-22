import type { PluginKvScope, PluginKvStore } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import { migrate } from "./migrations.ts";
import type { SqliteDatabase } from "./sqlite-database.ts";

/**
 * Plugin key-value data in the `plugin_kv` table (brief 10.3, ADR-0020). Values are stored as JSON
 * text; the server is the only writer (principle 5).
 */
export class SqlitePluginKvStore implements PluginKvStore {
  readonly #db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.#db = db;
    migrate(db);
  }

  async get(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<unknown, DomainError>> {
    const row = this.#query(() =>
      this.#db.connection
        .prepare(
          "SELECT value_json FROM plugin_kv WHERE plugin_id = ? AND scope = ? AND owner_id = ? AND key = ?",
        )
        .get(pluginId, scope.kind, ownerOf(scope), key),
    );
    if (!row.ok) return row;
    return ok(row.value === undefined ? undefined : (JSON.parse(String(row.value.value_json)) as unknown));
  }

  async set(
    pluginId: string,
    scope: PluginKvScope,
    key: string,
    value: unknown,
  ): Promise<Result<void, DomainError>> {
    const done = this.#query(() =>
      this.#db.connection
        .prepare(
          `INSERT INTO plugin_kv (plugin_id, scope, owner_id, key, value_json) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (plugin_id, scope, owner_id, key) DO UPDATE SET value_json = excluded.value_json`,
        )
        .run(pluginId, scope.kind, ownerOf(scope), key, JSON.stringify(value ?? null)),
    );
    return done.ok ? ok() : done;
  }

  async delete(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<void, DomainError>> {
    const done = this.#query(() =>
      this.#db.connection
        .prepare("DELETE FROM plugin_kv WHERE plugin_id = ? AND scope = ? AND owner_id = ? AND key = ?")
        .run(pluginId, scope.kind, ownerOf(scope), key),
    );
    return done.ok ? ok() : done;
  }

  async deletePlugin(pluginId: string): Promise<Result<void, DomainError>> {
    const done = this.#query(() =>
      this.#db.connection.prepare("DELETE FROM plugin_kv WHERE plugin_id = ?").run(pluginId),
    );
    return done.ok ? ok() : done;
  }

  async list(
    pluginId: string,
    scope: PluginKvScope,
    prefix = "",
  ): Promise<Result<readonly string[], DomainError>> {
    const rows = this.#query(() =>
      this.#db.connection
        .prepare("SELECT key FROM plugin_kv WHERE plugin_id = ? AND scope = ? AND owner_id = ? ORDER BY key")
        .all(pluginId, scope.kind, ownerOf(scope)),
    );
    if (!rows.ok) return rows;
    // Filtered here, not with LIKE, so `%` and `_` in a prefix have no special meaning.
    return ok(rows.value.map((row) => String(row.key)).filter((key) => key.startsWith(prefix)));
  }

  #query<T>(work: () => T): Result<T, DomainError> {
    try {
      return ok(work());
    } catch (error) {
      return err(
        domainError("IO_ERROR", "The plugin data could not be used", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
}

function ownerOf(scope: PluginKvScope): string {
  return scope.kind === "user" ? scope.ownerId : "";
}
