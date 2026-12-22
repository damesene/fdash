import type { DomainError, EntryKind, EntryName, Result } from "@fdash-app/domain";
import type { ByteRange, ByteSource } from "../ports/vfs-provider.ts";

/**
 * The calls a mounted root makes into the plugin code of its VFS provider (WIT `vfs`), wherever
 * that code runs: the plugin host for browsing (through `PluginHostCoordinator`), a plugin sandbox
 * of a plan job for copying out (ADR-0013). Paths are relative to the mount's root.
 */
export interface MountCalls {
  stat(path: readonly EntryName[]): Promise<Result<MountEntryInfo, DomainError>>;
  list(path: readonly EntryName[], cursor?: string): Promise<Result<MountPage, DomainError>>;
  read(path: readonly EntryName[], range?: ByteRange): Promise<Result<ByteSource, DomainError>>;
  /** Tells the plugin the mount is gone; never fails. */
  close(): Promise<void>;
}

/** One item inside a mount, as the provider describes it. */
export interface MountEntryInfo {
  readonly name: EntryName;
  readonly kind: EntryKind;
  readonly size?: number;
  readonly mtimeMs?: number;
  readonly childCount?: number;
}

/** One page of a folder inside a mount; more follow while `cursor` is set. */
export interface MountPage {
  readonly entries: readonly MountEntryInfo[];
  readonly cursor?: string;
}

/**
 * The source file of a mount, read at any offset through the core (WIT `source.read`): through the
 * configured root, or through the outer mount for an archive inside an archive.
 */
export interface MountSource {
  read(offset: number, length: number): Promise<Result<ByteSource, DomainError>>;
}

/**
 * A mount as the process running its provider knows it: the number the core gave it (WIT
 * `mount-id`) and how its source is read. A process that has not opened mount `id` (it was
 * restarted) answers `PLUGIN_ERROR` with `details.reason: "mountClosed"`; the caller opens it again.
 */
export interface MountHandle {
  readonly id: number;
  readonly source: MountSource;
}

/** `details.reason` of a call on a mount the plugin process does not have open. */
export const MOUNT_CLOSED_REASON = "mountClosed";

/** `details.reason` of a listing refused because the archive changed; the mount was closed. */
export const SOURCE_CHANGED_REASON = "sourceChanged";
