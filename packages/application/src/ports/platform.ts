import type { DomainError, Result, VfsPath } from "@fdash-app/domain";

export interface PlatformCapabilities {
  readonly openWithSystem: boolean;
  readonly revealInOs: boolean;
}

/**
 * Native integrations of the host (desktop app). The server implementation supports none of them;
 * the UI hides the corresponding commands through `when` clauses.
 *
 * Errors: `UNSUPPORTED` when the capability is false.
 */
export interface Platform {
  readonly host: "server" | "desktop";
  capabilities(): PlatformCapabilities;
  openWithSystem(path: VfsPath): Promise<Result<void, DomainError>>;
  revealInOs(path: VfsPath): Promise<Result<void, DomainError>>;
}
