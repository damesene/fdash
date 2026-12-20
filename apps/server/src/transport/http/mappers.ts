import { toPathDto } from "@fdash/adapters-node";
import type { DirectoryListingDto, EntryDto, RootDto, UserDto } from "@fdash/contracts";
import {
  type DirectoryListing,
  displayName,
  type Entry,
  type Root,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";

/** Domain to wire mapping lives at the boundary (brief 4.1): contracts know nothing about the domain. */

export function toRootDto(root: Root): RootDto {
  return { path: toPathDto(root.path), label: root.label, capabilities: { ...root.capabilities } };
}

export function toUserDto(identity: UserIdentity): UserDto {
  return { id: identity.id, displayName: identity.displayName };
}

export function toEntryDto(entry: Entry): EntryDto {
  return {
    path: toPathDto(entry.path),
    displayName: displayName(entry.name),
    kind: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    mtimeMs: entry.mtimeMs,
    ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    isHidden: entry.isHidden,
    ...(entry.symlink === undefined
      ? {}
      : { symlink: entry.symlink.target === undefined ? {} : { target: toPathDto(entry.symlink.target) } }),
  };
}

export function toListingDto(path: VfsPath, listing: DirectoryListing): DirectoryListingDto {
  return {
    path: toPathDto(path),
    entries: listing.entries.map(toEntryDto),
    complete: listing.complete,
    ...(listing.cursor === undefined ? {} : { cursor: listing.cursor }),
  };
}
