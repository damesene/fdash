import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ByteSource,
  CachedRendition,
  Clock,
  Logger,
  RenditionCache,
  RenditionInfo,
} from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  err,
  ok,
  RENDITION_FORMATS,
  type RenditionFormat,
  type Result,
} from "@fdash-app/domain";
import { SqliteDatabase } from "../persistence/sqlite/sqlite-database.ts";
import { renameWithRetry } from "../system/rename-with-retry.ts";

/**
 * Version of the index's table; another version is discarded (it is a cache). 2: the source
 * image's size (`source_width`, `source_height`).
 */
const INDEX_VERSION = 2;
/** Remembered failures kept at most; the oldest go first. */
const MAX_FAILURES = 100_000;
/** A read refreshes an entry's use time at most this often, so serving does not write each time. */
const TOUCH_INTERVAL_MS = 60_000;

export interface FsRenditionCacheOptions {
  /** `<config>/cache/renditions`. */
  readonly dir: string;
  /** Rendition bytes kept at most (default 1 GiB, `renditions.cacheMegabytes`). */
  readonly maxBytes: number;
  readonly clock: Clock;
  readonly logger: Logger;
}

interface Row {
  readonly key: string;
  readonly kind: string;
  readonly format: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly source_width: number | null;
  readonly source_height: number | null;
  readonly placeholder_format: string | null;
  readonly placeholder_value: string | null;
  readonly bytes: number;
  readonly reason: string | null;
  readonly used_at: number;
}

/**
 * Renditions on disk (ADR-0034): one file per rendition below the cache folder, named by the
 * SHA-256 of its key, and an index in SQLite (`index.db` in the same folder) with what each
 * rendition is, its placeholder, its size and when it was last used, plus remembered failures.
 * Keeps the bytes at or below `maxBytes` by evicting the entries used longest ago. Deleting the
 * folder empties the cache; an index of another version is discarded at start. Only the server
 * process opens it.
 */
export class FsRenditionCache implements RenditionCache {
  readonly #options: FsRenditionCacheOptions;
  readonly #db: SqliteDatabase;
  #total: number;

  private constructor(options: FsRenditionCacheOptions, db: SqliteDatabase) {
    this.#options = options;
    this.#db = db;
    const row = db.connection.prepare("SELECT COALESCE(SUM(bytes), 0) AS total FROM renditions").get();
    this.#total = Number(row?.total ?? 0);
  }

  /** Opens (or creates) the cache in `options.dir`. Startup code. */
  static async open(options: FsRenditionCacheOptions): Promise<FsRenditionCache> {
    await mkdir(options.dir, { recursive: true });
    const db = SqliteDatabase.open(join(options.dir, "index.db"));
    if (Number(db.pragma("user_version")) !== INDEX_VERSION) {
      db.connection.exec("DROP TABLE IF EXISTS renditions");
      db.connection.exec(`CREATE TABLE renditions (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        format TEXT,
        width INTEGER,
        height INTEGER,
        source_width INTEGER,
        source_height INTEGER,
        placeholder_format TEXT,
        placeholder_value TEXT,
        bytes INTEGER NOT NULL,
        reason TEXT,
        used_at INTEGER NOT NULL
      ) WITHOUT ROWID`);
      db.connection.exec("CREATE INDEX renditions_used ON renditions (kind, used_at)");
      db.connection.exec(`PRAGMA user_version = ${INDEX_VERSION}`);
    }
    return new FsRenditionCache(options, db);
  }

  /** Rendition bytes held now. */
  get totalBytes(): number {
    return this.#total;
  }

  async lookup(keys: readonly string[]): Promise<ReadonlyMap<string, CachedRendition>> {
    const found = new Map<string, CachedRendition>();
    const select = this.#db.connection.prepare("SELECT * FROM renditions WHERE key = ?");
    for (const key of keys) {
      const row = select.get(key) as Row | undefined;
      const entry = row === undefined ? undefined : entryOf(row);
      if (entry !== undefined) found.set(key, entry);
    }
    return found;
  }

  async read(
    key: string,
  ): Promise<Result<{ readonly info: RenditionInfo; readonly bytes: ByteSource }, DomainError>> {
    const row = this.#db.connection.prepare("SELECT * FROM renditions WHERE key = ?").get(key) as
      | Row
      | undefined;
    const entry = row === undefined ? undefined : entryOf(row);
    if (row === undefined || entry?.kind !== "ready") return err(domainError("NOT_FOUND", "Not cached"));
    let bytes: Uint8Array;
    try {
      bytes = await readFile(this.#file(key, entry.format));
    } catch {
      // The file went away (deleted by hand, a full disk at write time): forget the entry.
      this.#delete(row);
      return err(domainError("NOT_FOUND", "Not cached"));
    }
    const now = this.#options.clock.now();
    if (now - row.used_at > TOUCH_INTERVAL_MS) {
      this.#db.connection.prepare("UPDATE renditions SET used_at = ? WHERE key = ?").run(now, key);
    }
    const { kind: _kind, bytes: _size, ...info } = entry;
    return ok({ info, bytes: once(bytes) });
  }

  async store(key: string, info: RenditionInfo, bytes: Uint8Array): Promise<Result<void, DomainError>> {
    if (bytes.length > this.#options.maxBytes) return ok(undefined);
    const file = this.#file(key, info.format);
    const partial = `${file}.partial`;
    try {
      await mkdir(join(this.#options.dir, hashOf(key).slice(0, 2)), { recursive: true });
      await writeFile(partial, bytes);
      await renameWithRetry(partial, file);
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined);
      return err(domainError("IO_ERROR", "The rendition could not be written", { reason: codeOf(error) }));
    }
    const old = this.#db.connection.prepare("SELECT bytes FROM renditions WHERE key = ?").get(key);
    this.#db.connection
      .prepare(
        `INSERT OR REPLACE INTO renditions
           (key, kind, format, width, height, source_width, source_height, placeholder_format,
            placeholder_value, bytes, reason, used_at)
         VALUES (?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        key,
        info.format,
        info.width,
        info.height,
        info.sourceSize?.width ?? null,
        info.sourceSize?.height ?? null,
        info.placeholder?.format ?? null,
        info.placeholder?.value ?? null,
        bytes.length,
        this.#options.clock.now(),
      );
    this.#total += bytes.length - Number(old?.bytes ?? 0);
    await this.#evict();
    return ok(undefined);
  }

  async storeFailure(key: string, reason: string): Promise<void> {
    this.#db.connection
      .prepare(
        `INSERT OR REPLACE INTO renditions (key, kind, bytes, reason, used_at) VALUES (?, 'failed', 0, ?, ?)`,
      )
      .run(key, reason.slice(0, 64), this.#options.clock.now());
    const count = this.#db.connection
      .prepare("SELECT COUNT(*) AS n FROM renditions WHERE kind = 'failed'")
      .get();
    const extra = Number(count?.n ?? 0) - MAX_FAILURES;
    if (extra > 0) {
      this.#db.connection
        .prepare(
          `DELETE FROM renditions WHERE key IN
             (SELECT key FROM renditions WHERE kind = 'failed' ORDER BY used_at LIMIT ?)`,
        )
        .run(extra);
    }
  }

  close(): void {
    this.#db.close();
  }

  /** Removes the entries used longest ago until the bytes fit the limit. */
  async #evict(): Promise<void> {
    const oldest = this.#db.connection.prepare(
      "SELECT * FROM renditions WHERE kind = 'ready' ORDER BY used_at, key LIMIT 64",
    );
    while (this.#total > this.#options.maxBytes) {
      const rows = oldest.all() as unknown as Row[];
      if (rows.length === 0) break;
      for (const row of rows) {
        if (this.#total <= this.#options.maxBytes) break;
        this.#delete(row);
        await rm(this.#file(row.key, (row.format ?? "webp") as RenditionFormat), { force: true }).catch(
          (error: unknown) =>
            this.#options.logger.warn("An evicted rendition could not be deleted", { reason: codeOf(error) }),
        );
      }
    }
  }

  #delete(row: Row): void {
    this.#db.connection.prepare("DELETE FROM renditions WHERE key = ?").run(row.key);
    this.#total -= row.bytes;
  }

  #file(key: string, format: RenditionFormat): string {
    const hash = hashOf(key);
    return join(this.#options.dir, hash.slice(0, 2), `${hash}.${format}`);
  }
}

function entryOf(row: Row): CachedRendition | undefined {
  if (row.kind === "failed") return { kind: "failed", reason: row.reason ?? "failed" };
  const format = RENDITION_FORMATS.find((candidate) => candidate === row.format);
  if (row.kind !== "ready" || format === undefined) return undefined;
  return {
    kind: "ready",
    bytes: row.bytes,
    format,
    width: row.width ?? 0,
    height: row.height ?? 0,
    ...(row.source_width === null || row.source_height === null
      ? {}
      : { sourceSize: { width: row.source_width, height: row.source_height } }),
    ...(row.placeholder_format === null || row.placeholder_value === null
      ? {}
      : { placeholder: { format: row.placeholder_format, value: row.placeholder_value } }),
  };
}

function hashOf(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function codeOf(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "unknown";
}

async function* once(bytes: Uint8Array): ByteSource {
  yield bytes;
}
