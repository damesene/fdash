import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import { readJsonFile, writeJsonFileAtomic } from "./atomic-json-file.ts";
import type { VersionedFormat } from "./versioned-format.ts";

/** User ids become folder names: letters, digits, `-` and `_` only (v1 knows only `owner`). */
const SAFE_USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface PerUserJsonFileOptions<T, S> {
  /** The folder holding `users/<userId>/<fileName>` (the configuration folder). */
  readonly folder: string;
  readonly fileName: string;
  /** What the file holds, for error messages ("settings", "tab sets"). */
  readonly what: string;
  readonly format: VersionedFormat<S>;
  /** The value of a user without a file. */
  readonly empty: T;
  /** Stored shape to value; a failure names the problem and makes the file unreadable. */
  readonly fromStored: (stored: S) => Result<T, string>;
  readonly toStored: (value: T) => S;
}

/**
 * One versioned JSON file per user under `users/<userId>/` (brief 10.2, ADR-0018), the storage of
 * the per-user repositories. Reads validate the file; an invalid file is an `IO_ERROR` naming it and
 * is never replaced. Changes of one user run one after another, so a revision check and the write
 * it guards cannot interleave with another change; every write is atomic.
 */
export class PerUserJsonFile<T, S> {
  readonly #options: PerUserJsonFileOptions<T, S>;
  readonly #queues = new Map<UserId, Promise<unknown>>();
  #writes = 0;

  constructor(options: PerUserJsonFileOptions<T, S>) {
    this.#options = options;
  }

  async read(userId: UserId): Promise<Result<T, DomainError>> {
    const { fileName, what, format, empty, fromStored } = this.#options;
    const invalid = (reason: string) =>
      err(
        domainError("IO_ERROR", `Stored ${what} are unreadable`, {
          file: `users/${userId}/${fileName}`,
          reason,
        }),
      );
    let read: Awaited<ReturnType<typeof readJsonFile>>;
    try {
      read = await readJsonFile(this.#file(userId));
    } catch (error) {
      return invalid(errorCode(error));
    }
    if (read.status === "missing") return ok(empty);
    if (read.status === "invalid") return invalid(read.message);
    const decoded = format.decode(read.value);
    if (!decoded.ok) return invalid(decoded.error.message);
    const value = fromStored(decoded.value);
    return value.ok ? value : invalid(value.error);
  }

  /**
   * Reads the user's value, lets `change` compute the next one (or refuse, for example with
   * `CONFLICT`) and writes it. Changes of one user run in order.
   */
  update(userId: UserId, change: (current: T) => Result<T, DomainError>): Promise<Result<T, DomainError>> {
    const run = async (): Promise<Result<T, DomainError>> => {
      const current = await this.read(userId);
      if (!current.ok) return current;
      const next = change(current.value);
      if (!next.ok) return next;
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file(userId),
          this.#options.format.encode(this.#options.toStored(next.value)),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        // Only the error code: the message names OS paths, which never leave the server.
        return err(
          domainError("IO_ERROR", `The ${this.#options.what} could not be saved`, {
            reason: errorCode(error),
          }),
        );
      }
      return next;
    };
    const previous = this.#queues.get(userId) ?? Promise.resolve();
    const result = previous.then(run, run);
    this.#queues.set(userId, result);
    const forget = () => {
      if (this.#queues.get(userId) === result) this.#queues.delete(userId);
    };
    // Handles both outcomes, so a failed run never becomes an unhandled rejection here.
    result.then(forget, forget);
    return result;
  }

  /**
   * Reads the file of every user once, at startup: an invalid file stops startup with a message
   * naming the file and the problem (brief 10.2), instead of failing later on first use.
   */
  async verifyAll(): Promise<Result<void, DomainError>> {
    let users: string[];
    try {
      users = await readdir(join(this.#options.folder, "users"));
    } catch (error) {
      if (errorCode(error) === "ENOENT") return ok(undefined);
      return err(
        domainError("IO_ERROR", `The users folder of the ${this.#options.what} is unreadable`, {
          file: "users",
          reason: errorCode(error),
        }),
      );
    }
    for (const user of users.sort()) {
      if (!SAFE_USER_ID.test(user)) continue;
      const read = await this.read(user as UserId);
      if (!read.ok) return read;
    }
    return ok(undefined);
  }

  /** The file of a user; user ids that are not safe as a folder name are refused. */
  #file(userId: UserId): string {
    if (!SAFE_USER_ID.test(userId))
      throw new Error(`User id unusable as a folder name: ${JSON.stringify(userId)}`);
    return join(this.#options.folder, "users", userId, this.#options.fileName);
  }
}

/** A revision conflict (ADR-0019) with the revision stored now. */
export function revisionConflict(what: string, currentRevision: number): DomainError {
  return domainError("CONFLICT", `The ${what} changed elsewhere; reload and try again`, {
    currentRevision,
  });
}

function errorCode(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "unknown";
}
