import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";

export interface IdempotencyCacheOptions {
  readonly clock: Clock;
  /** How long a key is remembered after its first use. */
  readonly ttlMs: number;
  /** Upper bound of remembered keys; the oldest are forgotten first. */
  readonly maxEntries: number;
}

interface Entry<T> {
  readonly fingerprint: string;
  readonly outcome: Promise<T>;
  readonly expiresAt: number;
}

/**
 * Remembers the outcome of mutating requests by client idempotency key (B3, ADR-0017), so a
 * retried request (lost response, double click, reconnect) returns the original outcome instead of
 * acting twice. In memory only, with a limited lifetime: a restart forgets the keys, which is safe
 * because plan submission is idempotent by plan id on its own.
 *
 * - The same scope and key with the same request fingerprint returns the stored outcome, also while
 *   the first request is still running.
 * - The same key with a different request is a client bug: `CONFLICT`.
 * - A thrown error (a bug) is not remembered.
 */
export class IdempotencyCache<T> {
  readonly #options: IdempotencyCacheOptions;
  readonly #entries = new Map<string, Entry<T>>();

  constructor(options: IdempotencyCacheOptions) {
    this.#options = options;
  }

  async run(
    scope: string,
    key: string,
    fingerprint: string,
    work: () => Promise<T>,
  ): Promise<Result<T, DomainError>> {
    const now = this.#options.clock.now();
    this.#expire(now);
    const id = `${scope}\u0000${key}`;
    const existing = this.#entries.get(id);
    if (existing !== undefined) {
      if (existing.fingerprint !== fingerprint) {
        return err(domainError("CONFLICT", "The idempotency key was already used for a different request"));
      }
      return ok(await existing.outcome);
    }
    const outcome = work();
    this.#entries.set(id, { fingerprint, outcome, expiresAt: now + this.#options.ttlMs });
    while (this.#entries.size > this.#options.maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
    try {
      return ok(await outcome);
    } catch (error) {
      this.#entries.delete(id);
      throw error;
    }
  }

  get size(): number {
    return this.#entries.size;
  }

  #expire(now: number): void {
    for (const [id, entry] of this.#entries) {
      if (entry.expiresAt > now) break;
      this.#entries.delete(id);
    }
  }
}
