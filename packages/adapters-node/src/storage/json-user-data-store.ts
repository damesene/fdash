import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Logger, Revisioned, UserDataItem, UserDataStore } from "@fdash-app/application";
import type { UserDataDefinition } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import { renameWithRetry } from "../system/rename-with-retry.ts";
import { readJsonFile, writeJsonFileAtomic } from "./atomic-json-file.ts";
import { revisionConflict } from "./per-user-json-file.ts";
import { decodeEnvelope, type StoredContent } from "./user-data-envelope.ts";

/** User ids become folder names: letters, digits, `-` and `_` only (v1 knows only `owner`). */
const SAFE_USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface JsonUserDataStoreOptions {
  /** The configuration folder, which holds `users/<userId>/<key>.json`. */
  readonly folder: string;
  readonly definitions: readonly UserDataDefinition[];
  readonly logger: Logger;
  /** Files of the core in a user's folder (`settings.json`), never reported as orphans. */
  readonly coreFiles: readonly string[];
}

/**
 * The per-user data of features as JSON files (ADR-0032): `users/<userId>/<key>.json`, an envelope
 * `{ schemaVersion, revision, value }`. A document keeps its value and revision; a collection keeps
 * its items (`value`, each with `id`, `revision`, `updatedAt` and `value`) and in `revision` the last
 * revision it gave, so a deleted and re-created item never repeats one.
 *
 * Every operation of one user and key runs after the previous one; writes are atomic. A file of an
 * older `schemaVersion` is moved aside to `<key>.json.old` with a warning and the key starts empty
 * (no migrations until v1, AGENTS.md); a newer or invalid file is an `IO_ERROR` naming it and is
 * never replaced.
 */
export class JsonUserDataStore implements UserDataStore {
  readonly #options: JsonUserDataStoreOptions;
  readonly #queues = new Map<string, Promise<unknown>>();
  #writes = 0;

  constructor(options: JsonUserDataStoreOptions) {
    this.#options = options;
  }

  async getDocument(userId: UserId, key: string): Promise<Result<Revisioned<unknown>, DomainError>> {
    const read = await this.#run(userId, key, "document", keep);
    if (!read.ok) return read;
    return read.value.shape === "document" ? ok(read.value.document) : err(unknownKey(key));
  }

  async replaceDocument(
    userId: UserId,
    key: string,
    value: unknown,
    baseRevision: number,
  ): Promise<Result<Revisioned<unknown>, DomainError>> {
    let stored: Revisioned<unknown> | undefined;
    const written = await this.#run(userId, key, "document", (content) => {
      if (content.shape !== "document") return err(unknownKey(key));
      if (content.document.revision !== baseRevision) {
        return err(revisionConflict(key, content.document.revision));
      }
      stored = { value, revision: content.document.revision + 1 };
      return store({ shape: "document", document: stored });
    });
    return written.ok ? ok(stored ?? { value, revision: baseRevision + 1 }) : written;
  }

  async listItems(userId: UserId, key: string): Promise<Result<readonly UserDataItem[], DomainError>> {
    const read = await this.#run(userId, key, "collection", keep);
    if (!read.ok) return read;
    return read.value.shape === "collection" ? ok(read.value.items) : err(unknownKey(key));
  }

  async saveItem(
    userId: UserId,
    key: string,
    item: { readonly id: string; readonly value: unknown; readonly updatedAt: number },
    baseRevision: number | undefined,
  ): Promise<Result<UserDataItem, DomainError>> {
    let stored: UserDataItem | undefined;
    const maxItems = this.#definition(key)?.limits.maxItems;
    const written = await this.#run(userId, key, "collection", (content) => {
      if (content.shape !== "collection") return err(unknownKey(key));
      const { items, lastRevision } = content;
      const existing = items.find((candidate) => candidate.id === item.id);
      if (existing === undefined && baseRevision !== undefined) {
        return err(domainError("NOT_FOUND", "Item not found", { key, id: item.id }));
      }
      if (existing !== undefined && existing.revision !== baseRevision) {
        return err(revisionConflict(key, existing.revision));
      }
      if (existing === undefined && maxItems !== undefined && items.length >= maxItems) {
        return err(
          domainError("VALIDATION_ERROR", `At most ${maxItems} items can be saved`, { limit: maxItems }),
        );
      }
      const next: UserDataItem = { ...item, revision: lastRevision + 1 };
      stored = next;
      return store({
        shape: "collection",
        items:
          existing === undefined ? [...items, next] : items.map((old) => (old.id === item.id ? next : old)),
        lastRevision: next.revision,
      });
    });
    if (!written.ok) return written;
    return stored === undefined ? err(domainError("IO_ERROR", "The item was not stored")) : ok(stored);
  }

  async deleteItem(
    userId: UserId,
    key: string,
    id: string,
    baseRevision: number,
  ): Promise<Result<void, DomainError>> {
    const written = await this.#run(userId, key, "collection", (content) => {
      if (content.shape !== "collection") return err(unknownKey(key));
      const existing = content.items.find((item) => item.id === id);
      if (existing === undefined) return err(domainError("NOT_FOUND", "Item not found", { key, id }));
      if (existing.revision !== baseRevision) return err(revisionConflict(key, existing.revision));
      return store({
        shape: "collection",
        items: content.items.filter((item) => item.id !== id),
        lastRevision: content.lastRevision,
      });
    });
    return written.ok ? ok() : written;
  }

  /**
   * At startup: reads every user's file of every declared key (moving older ones aside, stopping on
   * an invalid one, brief 10.2) and reports files whose key is not declared (an orphan of a removed
   * feature) with a warning. Orphans are never deleted.
   */
  async verifyAll(): Promise<Result<void, DomainError>> {
    let users: string[];
    try {
      users = await readdir(join(this.#options.folder, "users"));
    } catch (error) {
      if (errorCode(error) === "ENOENT") return ok();
      return err(
        domainError("IO_ERROR", "The users folder is unreadable", {
          file: "users",
          reason: errorCode(error),
        }),
      );
    }
    for (const user of users.sort()) {
      if (!SAFE_USER_ID.test(user)) continue;
      const userId = user as UserId;
      for (const definition of this.#options.definitions) {
        const read = await this.#run(userId, definition.key, definition.shape, keep);
        if (!read.ok) return read;
      }
      await this.#reportOrphans(userId);
    }
    return ok();
  }

  async #reportOrphans(userId: UserId): Promise<void> {
    let files: string[];
    try {
      files = await readdir(join(this.#options.folder, "users", userId));
    } catch {
      return;
    }
    const known = new Set([
      ...this.#options.coreFiles,
      ...this.#options.definitions.map((definition) => `${definition.key}.json`),
    ]);
    for (const file of files.sort()) {
      if (!file.endsWith(".json") || file.startsWith(".") || known.has(file)) continue;
      this.#options.logger.warn("Stored user data of a key no feature declares is kept but not used", {
        userId,
        file: `users/${userId}/${file}`,
      });
    }
  }

  /**
   * Runs one operation on a user's key after the previous one: reads the file, lets `change`
   * answer the content (and whether to write it), writes it when asked.
   */
  #run(
    userId: UserId,
    key: string,
    shape: UserDataDefinition["shape"],
    change: (content: StoredContent) => Result<Outcome, DomainError>,
  ): Promise<Result<StoredContent, DomainError>> {
    const definition = this.#definition(key);
    if (definition?.shape !== shape) return Promise.resolve(err(unknownKey(key)));
    const run = async (): Promise<Result<StoredContent, DomainError>> => {
      const current = await this.#read(userId, definition);
      if (!current.ok) return current;
      const next = change(current.value);
      if (!next.ok) return next;
      if (!next.value.write) return ok(next.value.content);
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file(userId, key),
          encode(definition, next.value.content),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        // Only the error code: the message names OS paths, which never leave the server.
        return err(domainError("IO_ERROR", `The ${key} could not be saved`, { reason: errorCode(error) }));
      }
      return ok(next.value.content);
    };
    const queue = `${userId}/${key}`;
    const result = (this.#queues.get(queue) ?? Promise.resolve()).then(run, run);
    this.#queues.set(queue, result);
    const forget = () => {
      if (this.#queues.get(queue) === result) this.#queues.delete(queue);
    };
    result.then(forget, forget);
    return result;
  }

  async #read(userId: UserId, definition: UserDataDefinition): Promise<Result<StoredContent, DomainError>> {
    const name = `users/${userId}/${definition.key}.json`;
    const invalid = (reason: string) =>
      err(domainError("IO_ERROR", `Stored ${definition.key} are unreadable`, { file: name, reason }));
    const file = this.#file(userId, definition.key);
    let read: Awaited<ReturnType<typeof readJsonFile>>;
    try {
      read = await readJsonFile(file);
    } catch (error) {
      return invalid(errorCode(error));
    }
    if (read.status === "missing") return ok(emptyContent(definition));
    if (read.status === "invalid") return invalid(read.message);
    const decoded = decodeEnvelope(definition, read.value);
    if (decoded.status === "invalid") return invalid(decoded.message);
    if (decoded.status === "current") return ok(decoded.content);
    try {
      await renameWithRetry(file, `${file}.old`);
    } catch (error) {
      return invalid(`moving the older file aside failed: ${errorCode(error)}`);
    }
    this.#options.logger.warn("Stored user data of an older version moved aside; the feature starts empty", {
      userId,
      file: `${name}.old`,
      storedVersion: decoded.storedVersion,
      currentVersion: definition.schemaVersion,
    });
    return ok(emptyContent(definition));
  }

  #definition(key: string): UserDataDefinition | undefined {
    return this.#options.definitions.find((definition) => definition.key === key);
  }

  /** The file of a user's key; ids that are not safe as a folder name are refused. */
  #file(userId: UserId, key: string): string {
    if (!SAFE_USER_ID.test(userId)) {
      throw new Error(`User id unusable as a folder name: ${JSON.stringify(userId)}`);
    }
    return join(this.#options.folder, "users", userId, `${key}.json`);
  }
}

/** What an operation answers: the content, and whether it changed and must be written. */
interface Outcome {
  readonly content: StoredContent;
  readonly write: boolean;
}

/** Reads only. */
function keep(content: StoredContent): Result<Outcome, DomainError> {
  return ok({ content, write: false });
}

/** Writes `content`. */
function store(content: StoredContent): Result<Outcome, DomainError> {
  return ok({ content, write: true });
}

function emptyContent(definition: UserDataDefinition): StoredContent {
  return definition.shape === "document"
    ? { shape: "document", document: { value: definition.empty, revision: 0 } }
    : { shape: "collection", items: [], lastRevision: 0 };
}

function encode(definition: UserDataDefinition, content: StoredContent): Record<string, unknown> {
  return content.shape === "document"
    ? {
        schemaVersion: definition.schemaVersion,
        revision: content.document.revision,
        value: content.document.value,
      }
    : { schemaVersion: definition.schemaVersion, revision: content.lastRevision, value: content.items };
}

function unknownKey(key: string): DomainError {
  return domainError("NOT_FOUND", "Unknown user data key", { key });
}

function errorCode(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "unknown";
}
