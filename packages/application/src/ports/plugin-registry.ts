import type { DomainError, Result } from "@fdash-app/domain";
import type { PluginOperationDeclaration, PluginView, VfsProviderDeclaration } from "../plugins.ts";

/**
 * Installed and built-in plugins with their status, as found at startup (brief 8.3). Implemented by
 * the application's `PluginManager`; mounts and plugin jobs read contributions through it.
 *
 * Errors: `NOT_FOUND` for an unknown plugin.
 */
export interface PluginRegistry {
  list(): Promise<Result<readonly PluginView[], DomainError>>;
  get(id: string): Promise<Result<PluginView, DomainError>>;
  /** VFS providers of enabled plugins, for opening files as folders. */
  vfsProviders(): Promise<Result<readonly VfsProviderDeclaration[], DomainError>>;
  /** Operations of enabled plugins (pack, unpack, ...). */
  operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
}
