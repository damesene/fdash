import { type JobId, type MountSpec, mountSpecOf, type RootId } from "@fdash/domain";

/**
 * Lifetime of temporary mounts (archives opened as folders, brief 7.7). Pure state model: the
 * `RootResolver` applies it and opens or disposes providers accordingly.
 *
 * A mount lives while something holds it:
 * - a client (one browser connection) that shows it in a tab, reported as the full set of mounted
 *   roots it uses;
 * - a job whose plan reads from it (queued, running, waiting for input);
 * - a mount nested in it (an archive inside the archive).
 * Without holders it becomes idle and is disposed after a grace period. Mounts are memory only:
 * after a restart they are recreated from the paths in tabs and plans, because their root ids are
 * derived from source and provider (ADR-0004).
 */
export type MountHolder =
  | { readonly kind: "client"; readonly id: string }
  | { readonly kind: "job"; readonly id: JobId }
  | { readonly kind: "mount"; readonly rootId: RootId };

export interface MountEntry {
  readonly rootId: RootId;
  readonly spec: MountSpec;
  /** Holder keys (see {@link holderKey}). */
  readonly holders: ReadonlySet<string>;
  /** Set exactly when `holders` is empty. */
  readonly idleSince?: number;
}

export interface MountTable {
  readonly entries: ReadonlyMap<RootId, MountEntry>;
}

export const EMPTY_MOUNT_TABLE: MountTable = { entries: new Map() };

export function holderKey(holder: MountHolder): string {
  switch (holder.kind) {
    case "client":
      return `client:${holder.id}`;
    case "job":
      return `job:${holder.id}`;
    case "mount":
      return `mount:${holder.rootId}`;
  }
}

/**
 * Adds `holder` to a mount and, for a nested mount, makes the mount hold its source's mount. A
 * configured root id is ignored (nothing to hold).
 */
export function acquireMount(table: MountTable, rootId: RootId, holder: MountHolder): MountTable {
  const spec = mountSpecOf(rootId);
  if (spec === undefined) {
    return table;
  }
  const entries = new Map(table.entries);
  addHolder(entries, rootId, spec, holderKey(holder));
  return { entries };
}

function addHolder(entries: Map<RootId, MountEntry>, rootId: RootId, spec: MountSpec, key: string): void {
  const existing = entries.get(rootId);
  const holders = new Set(existing?.holders ?? []);
  holders.add(key);
  entries.set(rootId, { rootId, spec, holders });
  if (existing === undefined) {
    const parentSpec = mountSpecOf(spec.source.rootId);
    if (parentSpec !== undefined) {
      addHolder(entries, spec.source.rootId, parentSpec, holderKey({ kind: "mount", rootId }));
    }
  }
}

/**
 * Records a mount opened on access without a holder yet (a tab path after a restart, before the
 * client reports its mounts): it starts idle at `now`, so it expires unless something acquires it.
 * No change when the mount is already present.
 */
export function ensureMount(table: MountTable, rootId: RootId, now: number): MountTable {
  if (table.entries.has(rootId) || mountSpecOf(rootId) === undefined) {
    return table;
  }
  const opening: MountHolder = { kind: "client", id: "\u0000opening" };
  return releaseHolder(acquireMount(table, rootId, opening), opening, now);
}

/** Removes `holder` from every mount; mounts left without holders become idle at `now`. */
export function releaseHolder(table: MountTable, holder: MountHolder, now: number): MountTable {
  const key = holderKey(holder);
  const entries = new Map(table.entries);
  for (const entry of table.entries.values()) {
    if (entry.holders.has(key)) {
      entries.set(entry.rootId, withoutHolder(entry, key, now));
    }
  }
  return { entries };
}

/** Replaces the set of mounted roots a client uses (its open tabs). */
export function setClientMounts(
  table: MountTable,
  clientId: string,
  rootIds: readonly RootId[],
  now: number,
): MountTable {
  const holder: MountHolder = { kind: "client", id: clientId };
  let next = releaseHolder(table, holder, now);
  for (const rootId of rootIds) {
    next = acquireMount(next, rootId, holder);
  }
  return next;
}

/**
 * Idle mounts whose grace period has passed, innermost first. Disposing one may make its parent
 * idle; call again after {@link removeMount}.
 */
export function expiredMounts(table: MountTable, now: number, graceMs: number): readonly RootId[] {
  return [...table.entries.values()]
    .filter((entry) => entry.idleSince !== undefined && now - entry.idleSince >= graceMs)
    .sort((a, b) => b.rootId.length - a.rootId.length)
    .map((entry) => entry.rootId);
}

/**
 * Removes a mount after its provider was disposed (idle, its plugin disabled, its source gone) and
 * releases its hold on the parent mount. Mounts nested in it are removed too, innermost first, so
 * the result never holds a mount whose source mount is gone; returns the removed ids.
 */
export function removeMount(
  table: MountTable,
  rootId: RootId,
  now: number,
): { readonly table: MountTable; readonly removed: readonly RootId[] } {
  const removed = [...table.entries.keys()]
    .filter((id) => id === rootId || id.startsWith(`${rootId}:/`))
    .sort((a, b) => b.length - a.length);
  if (removed.length === 0) {
    return { table, removed };
  }
  const entries = new Map(table.entries);
  for (const id of removed) {
    entries.delete(id);
  }
  const parent = mountSpecOf(rootId)?.source.rootId;
  const parentEntry = parent === undefined ? undefined : entries.get(parent);
  if (parentEntry !== undefined) {
    entries.set(parentEntry.rootId, withoutHolder(parentEntry, holderKey({ kind: "mount", rootId }), now));
  }
  return { table: { entries }, removed };
}

function withoutHolder(entry: MountEntry, key: string, now: number): MountEntry {
  const holders = new Set(entry.holders);
  holders.delete(key);
  if (holders.size > 0) {
    return { rootId: entry.rootId, spec: entry.spec, holders };
  }
  return { rootId: entry.rootId, spec: entry.spec, holders, idleSince: entry.idleSince ?? now };
}
