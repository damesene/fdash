import type { Clock, PlanStore, StoredPlan } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  err,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type UserId,
  type VfsPath,
} from "@fdash-app/domain";

export interface MemoryPlanStoreOptions {
  readonly clock: Clock;
  /** Expiry from the last access (`plans.ttlMinutes`). */
  readonly ttlMs: number;
  /** Pending plans per user (`plans.maxPerUser`); the least recently used is evicted beyond it. */
  readonly maxPerUser: number;
  /** Estimated bytes of all pending plans (`plans.maxTotalMegabytes`). */
  readonly maxTotalBytes: number;
}

interface Entry {
  readonly plan: Plan;
  readonly ownerId: UserId;
  readonly bytes: number;
  lastAccess: number;
}

/**
 * The production `PlanStore` (brief 10.4): in memory, lost on restart, TTL from the last access,
 * per-user and total size caps with least-recently-used eviction. A `Map` keeps insertion order,
 * and every access re-inserts its entry, so iteration runs from least to most recently used.
 */
export class MemoryPlanStore implements PlanStore {
  readonly #options: MemoryPlanStoreOptions;
  readonly #entries = new Map<PlanId, Entry>();
  #totalBytes = 0;

  constructor(options: MemoryPlanStoreOptions) {
    this.#options = options;
  }

  /** Estimated bytes held, for tests and diagnostics. */
  get totalBytes(): number {
    return this.#totalBytes;
  }

  async put(plan: Plan, ownerId: UserId): Promise<StoredPlan> {
    const now = this.#options.clock.now();
    this.#remove(plan.id);
    const entry: Entry = { plan, ownerId, bytes: estimatePlanBytes(plan), lastAccess: now };
    this.#entries.set(plan.id, entry);
    this.#totalBytes += entry.bytes;
    this.#evict(ownerId, plan.id);
    return { plan, expiresAt: now + this.#options.ttlMs };
  }

  async get(id: PlanId, ownerId: UserId): Promise<Result<StoredPlan, DomainError>> {
    const now = this.#options.clock.now();
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.ownerId !== ownerId || this.#expired(entry, now)) {
      if (entry !== undefined && this.#expired(entry, now)) this.#remove(id);
      return err(domainError("PLAN_EXPIRED", "The plan expired or does not exist", { planId: id }));
    }
    entry.lastAccess = now;
    this.#entries.delete(id);
    this.#entries.set(id, entry);
    return ok({ plan: entry.plan, expiresAt: now + this.#options.ttlMs });
  }

  async delete(id: PlanId, ownerId: UserId): Promise<void> {
    if (this.#entries.get(id)?.ownerId === ownerId) this.#remove(id);
  }

  async sweep(now: number): Promise<number> {
    let removed = 0;
    for (const [id, entry] of this.#entries) {
      if (this.#expired(entry, now)) {
        this.#remove(id);
        removed += 1;
      }
    }
    return removed;
  }

  #expired(entry: Entry, now: number): boolean {
    return now - entry.lastAccess > this.#options.ttlMs;
  }

  /** Evicts least recently used plans of the owner, then of anyone, never the plan just stored. */
  #evict(ownerId: UserId, keep: PlanId): void {
    let owned = 0;
    for (const entry of this.#entries.values()) if (entry.ownerId === ownerId) owned += 1;
    for (const [id, entry] of this.#entries) {
      if (owned <= this.#options.maxPerUser) break;
      if (id !== keep && entry.ownerId === ownerId) {
        this.#remove(id);
        owned -= 1;
      }
    }
    for (const id of [...this.#entries.keys()]) {
      if (this.#totalBytes <= this.#options.maxTotalBytes) break;
      if (id !== keep) this.#remove(id);
    }
  }

  #remove(id: PlanId): void {
    const entry = this.#entries.get(id);
    if (entry === undefined) return;
    this.#entries.delete(id);
    this.#totalBytes -= entry.bytes;
  }
}

/** A cheap estimate of a plan's memory: path segment bytes plus `writeFile` content. */
export function estimatePlanBytes(plan: Plan): number {
  let bytes = 256 + plan.title.length * 2;
  for (const operation of plan.operations) bytes += 64 + operationBytes(operation);
  return bytes;
}

function operationBytes(operation: Operation): number {
  switch (operation.type) {
    case "mkdir":
    case "delete":
      return pathBytes(operation.path);
    case "copy":
    case "move":
      return pathBytes(operation.from) + pathBytes(operation.to);
    case "rename":
      return pathBytes(operation.path) + operation.newName.length * 2;
    case "writeFile":
      return pathBytes(operation.path) + operation.content.byteLength;
    case "pluginOperation":
      return (
        JSON.stringify(operation.input ?? null).length * 2 +
        [...operation.inputs, ...operation.declaredOutputs].reduce((sum, path) => sum + pathBytes(path), 0)
      );
  }
}

function pathBytes(path: VfsPath): number {
  return 32 + path.toString().length * 2;
}
