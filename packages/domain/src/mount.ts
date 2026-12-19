import type { VfsPath } from "./vfs-path.ts";

/**
 * Mounts a path lies in, outermost first. Empty for a path in a configured root. The UI builds the
 * breadcrumb from it: `media / a.zip / dir` with `a.zip` leading back to the source folder.
 */
export function mountChain(path: VfsPath): readonly NonNullable<VfsPath["mount"]>[] {
  const chain: NonNullable<VfsPath["mount"]>[] = [];
  for (let mount = path.mount; mount !== undefined; mount = mount.source.mount) {
    chain.unshift(mount);
  }
  return chain;
}

/**
 * The path, its ancestors, and for a path in a mount also the source file and its ancestors, up to
 * the configured root. Whatever removes or replaces one of these makes the path unreachable.
 */
export function pathLineage(path: VfsPath): readonly VfsPath[] {
  const lineage: VfsPath[] = [];
  let current: VfsPath | undefined = path;
  while (current !== undefined) {
    lineage.push(current);
    current = current.parent() ?? current.mount?.source;
  }
  return lineage;
}
