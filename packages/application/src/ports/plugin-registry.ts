import type { DomainError, Result } from "@fdash/domain";
import type { PluginDescriptor, PluginOperationDeclaration, VfsProviderDeclaration } from "../plugins.ts";

/**
 * Installed and built-in plugins with their enabled state. Draft for M5.
 *
 * Errors: `NOT_FOUND` for an unknown plugin, `VALIDATION_ERROR` for an invalid package,
 * `CONFLICT` when an id collides with a built-in plugin.
 */
export interface PluginRegistry {
  list(): Promise<Result<readonly PluginDescriptor[], DomainError>>;
  get(id: string): Promise<Result<PluginDescriptor, DomainError>>;
  /** VFS providers of enabled plugins, for opening files as folders. */
  vfsProviders(): Promise<Result<readonly VfsProviderDeclaration[], DomainError>>;
  /** Operations of enabled plugins (pack, unpack, ...). */
  operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
}
