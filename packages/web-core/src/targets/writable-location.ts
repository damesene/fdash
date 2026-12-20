/**
 * Whether files can be written into a folder: it lies directly in a root (not inside a mounted
 * archive, which is read-only in v1) and that root is writable. Copy and move targets, paste, the
 * folder picker and the share target all ask this.
 */
import type { RootDto, VfsPathDto } from "@fdash/contracts";

export function isWritableLocation(roots: readonly RootDto[], path: VfsPathDto): boolean {
  return (
    path.mount === undefined &&
    roots.some((root) => root.path.rootId === path.rootId && root.capabilities.writable)
  );
}
