import type { RootId } from "./ids.ts";

/** What a root supports. Rules that depend on the platform are expressed as capabilities. */
export interface RootCapabilities {
  readonly writable: boolean;
  readonly caseSensitive: boolean;
  readonly supportsSymlinks: boolean;
  readonly supportsPosixPermissions: boolean;
}

/** A named top-level location configured by the administrator, typically a mounted volume. */
export interface Root {
  readonly id: RootId;
  readonly label: string;
  readonly capabilities: RootCapabilities;
}
