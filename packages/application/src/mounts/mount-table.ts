import type { JobId, RootKey, VfsPath } from "@fdash-app/domain";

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
 * after a restart they are recreated from the paths in tabs and plans, because a path inside a mount
 * names its source and provider (ADR-0004). Entries are keyed by `VfsPath.rootKey`.
 */
export type MountHolder =
  | { readonly kind: "client"; readonly id: string }
  | { readonly kind: "job"; readonly id: JobId }
  | { readonly kind: "mount"; readonly key: RootKey };

export interface MountEntry {
  /** The mount's root directory. */
  readonly root: VfsPath;
  /** Holder keys (see {@link holderKey}). */
  readonly holders: ReadonlySet<string>;
  /** Set exactly when `holders` is empty. */
  readonly idleSince?: number;
}

export interface MountTable {
  readonly entries: ReadonlyMap<RootKey, MountEntry>;
}

export const EMPTY_MOUNT_TABLE: MountTable = { entries: new Map() };

export function holderKey(holder: MountHolder): string {
  switch (holder.kind) {
    case "client":
      return `client:${holder.id}`;
    case "job":
      return `job:${holder.id}`;
    case "mount":
      return `mount:${holder.key}`;
  }
}

/**
 * Adds `holder` to a mount and, for a nested mount, makes the mount hold its source's mount. A
 * path in a configured root is ignored (nothing to hold). Any path inside the mount may be given.
 */
export function acquireMount(table: MountTable, path: VfsPath, holder: MountHolder): MountTable {
  if (path.mount === undefined) {
    return table;
  }
  const entries = new Map(table.entries);
  addHolder(entries, path.rootPath, holderKey(holder));
  return { entries };
}

function addHolder(entries: Map<RootKey, MountEntry>, root: VfsPath, key: string): void {
  const existing = entries.get(root.rootKey);
  const holders = new Set(existing?.holders ?? []);
  holders.add(key);
  entries.set(root.rootKey, { root, holders });
  const source = root.mount?.source;
  if (existing === undefined && source?.mount !== undefined) {
    addHolder(entries, source.rootPath, holderKey({ kind: "mount", key: root.rootKey }));
  }
}

/** True when `root` is the mount `key` or nested in it. */
function isWithin(root: VfsPath, key: RootKey): boolean {
  for (
    let current: VfsPath | undefined = root;
    current?.mount !== undefined;
    current = current.mount.source
  ) {
    if (current.rootKey === key) {
      return true;
    }
  }
  return false;
}

/**
 * Records a mount opened on access without a holder yet (a tab path after a restart, before the
 * client reports its mounts): it starts idle at `now`, so it expires unless something acquires it.
 * No change when the mount is already present.
 */
export function ensureMount(table: MountTable, root: VfsPath, now: number): MountTable {
  if (table.entries.has(root.rootKey) || root.mount === undefined) {
    return table;
  }
  const opening: MountHolder = { kind: "client", id: "\u0000opening" };
  return releaseHolder(acquireMount(table, root, opening), opening, now);
}

/** Removes `holder` from every mount; mounts left without holders become idle at `now`. */
export function releaseHolder(table: MountTable, holder: MountHolder, now: number): MountTable {
  const key = holderKey(holder);
  const entries = new Map(table.entries);
  for (const entry of table.entries.values()) {
    if (entry.holders.has(key)) {
      entries.set(entry.root.rootKey, withoutHolder(entry, key, now));
    }
  }
  return { entries };
}

/** Replaces the set of mounted roots a client uses (its open tabs). */
export function setClientMounts(
  table: MountTable,
  clientId: string,
  paths: readonly VfsPath[],
  now: number,
): MountTable {
  const holder: MountHolder = { kind: "client", id: clientId };
  let next = releaseHolder(table, holder, now);
  for (const path of paths) {
    next = acquireMount(next, path, holder);
  }
  return next;
}

/**
 * Idle mounts whose grace period has passed, innermost first. Disposing one may make its parent
 * idle; call again after {@link removeMount}.
 */
export function expiredMounts(table: MountTable, now: number, graceMs: number): readonly VfsPath[] {
  return [...table.entries.values()]
    .filter((entry) => entry.idleSince !== undefined && now - entry.idleSince >= graceMs)
    .sort((a, b) => b.root.mountDepth - a.root.mountDepth)
    .map((entry) => entry.root);
}

/**
 * Removes a mount after its provider was disposed (idle, its plugin disabled, its source gone) and
 * releases its hold on the parent mount. Mounts nested in it are removed too, innermost first, so
 * the result never holds a mount whose source mount is gone; returns the removed ids.
 */
export function removeMount(
  table: MountTable,
  root: VfsPath,
  now: number,
): { readonly table: MountTable; readonly removed: readonly VfsPath[] } {
  const key = root.rootKey;
  const removed = [...table.entries.values()]
    .map((entry) => entry.root)
    .filter((candidate) => isWithin(candidate, key))
    .sort((a, b) => b.mountDepth - a.mountDepth);
  if (removed.length === 0) {
    return { table, removed };
  }
  const entries = new Map(table.entries);
  for (const item of removed) {
    entries.delete(item.rootKey);
  }
  const parent = root.mount?.source.rootKey;
  const parentEntry = parent === undefined ? undefined : entries.get(parent);
  if (parentEntry !== undefined) {
    entries.set(parent as RootKey, withoutHolder(parentEntry, holderKey({ kind: "mount", key }), now));
  }
  return { table: { entries }, removed };
}

function withoutHolder(entry: MountEntry, key: string, now: number): MountEntry {
  const holders = new Set(entry.holders);
  holders.delete(key);
  if (holders.size > 0) {
    return { root: entry.root, holders };
  }
  return { root: entry.root, holders, idleSince: entry.idleSince ?? now };
}
