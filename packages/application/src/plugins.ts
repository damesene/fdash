import type { DomainError, PlanId, VfsPath } from "@fdash/domain";

/**
 * Plugin types as the core sees them. Draft for M5: shapes may still change before the plugin
 * system is implemented.
 */

/** A change staged for the next start (brief 8.4). */
export type PluginPendingChange =
  | { readonly kind: "install"; readonly version: string }
  | { readonly kind: "upgrade"; readonly version: string }
  | { readonly kind: "remove" };

export interface PluginDescriptor {
  readonly id: string;
  /** The running version; for a plugin pending installation, the staged version. */
  readonly version: string;
  readonly source: "builtin" | "installed";
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly pending?: PluginPendingChange;
  /** Set when applying the pending change at the last start failed. */
  readonly pendingError?: DomainError;
}

export interface PluginState {
  readonly id: string;
  readonly installedVersion: string;
  readonly enabled: boolean;
  readonly crashCount: number;
  readonly disabledReason?: string;
}

/** Context passed to a plugin command handler. */
export interface PluginCommandContext {
  readonly selection: readonly VfsPath[];
  readonly cwd: VfsPath;
  readonly layout: "single" | "dual";
  readonly pointer: "fine" | "coarse";
}

/** Declarative result of a plugin command. */
export type PluginAction =
  | { readonly type: "none" }
  | { readonly type: "showMessage"; readonly level: "info" | "warning" | "error"; readonly text: string }
  | { readonly type: "openForm"; readonly formId: string; readonly schema: unknown }
  | { readonly type: "startTask"; readonly taskName: string; readonly input: unknown }
  | { readonly type: "submitPlan"; readonly planId: PlanId }
  | { readonly type: "openPath"; readonly path: VfsPath };

export interface PluginColumnValue {
  readonly path: VfsPath;
  readonly value: string | number | null;
}

export type PluginError = DomainError;
