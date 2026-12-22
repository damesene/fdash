import type { DomainError, Result } from "@fdash-app/domain";
import type { ByteSource } from "./vfs-provider.ts";

/** A file of a plugin's pages, ready to stream. */
export interface PluginAsset {
  readonly size: number;
  readonly mtimeMs: number;
  readonly data: ByteSource;
}

/**
 * Reads files of a plugin's web pages (brief 8.7) from the plugin's folder. The use case has
 * already checked that `file` is a relative path inside an allowed folder; the adapter still
 * refuses anything that resolves outside `location` (links included). `NOT_FOUND` when the file is
 * missing or not a regular file.
 */
export interface PluginAssetReader {
  read(location: string, file: readonly string[]): Promise<Result<PluginAsset, DomainError>>;
}
