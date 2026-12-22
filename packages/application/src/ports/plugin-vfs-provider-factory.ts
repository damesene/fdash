import type { DomainError, MountSpec, Result, VfsPath } from "@fdash-app/domain";
import type { CancellationSignal } from "./cancellation-signal.ts";
import type { VfsProvider } from "./vfs-provider.ts";

/** What {@link PluginVfsProviderFactory.open} needs to open a file as a folder. */
export interface MountOpenRequest {
  /** The mount's root directory (`root.mount` equals `spec`). */
  readonly root: VfsPath;
  readonly spec: MountSpec;
  /** Provider of the root holding the source file (itself a mount for an archive in an archive). */
  readonly source: VfsProvider;
  readonly signal?: CancellationSignal;
}

/**
 * Opens files as folders through VFS providers contributed by plugins (brief 8.6, ADR-0003).
 *
 * Promises (implemented by the plugin host adapter in M5):
 * - The provider code runs in the plugin's host process, never in the server process. It reads the
 *   source only through random-access reads that the adapter serves from `source.read(spec.source,
 *   range)`, so nested archives and remote roots work the same way and the plugin never gets an
 *   OS path.
 * - The returned provider has `root` equal to `request.root`, `writable: false` (v1), answers
 *   every mutation with `ROOT_READ_ONLY`, and streams `read` (ranges supported).
 * - `dispose` releases the provider in the host (`PluginHostPool.release` when it was the plugin's
 *   last use).
 *
 * Errors: `NOT_FOUND` (source or provider missing, plugin disabled), `UNSUPPORTED` (the file is
 * not in the provider's format), `PLUGIN_ERROR` (the plugin failed), `CANCELLED`.
 */
export interface PluginVfsProviderFactory {
  open(request: MountOpenRequest): Promise<Result<VfsProvider, DomainError>>;
}
