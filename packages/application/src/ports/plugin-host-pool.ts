import type {
  DomainError,
  EntryKind,
  EntryName,
  PixelSize,
  RenditionFormat,
  Result,
  VfsPath,
} from "@fdash-app/domain";
import type { MountEntryInfo, MountHandle, MountPage } from "../mounts/mount-calls.ts";
import type { PluginAction, PluginCommandContext } from "../plugins.ts";
import type { ByteRange, ByteSource } from "./vfs-provider.ts";

/** Why a plugin host process ended. */
export type PluginHostExitReason =
  /** Stopped on request (idle shutdown, plugin disabled, killed after a timeout, shutdown). */
  | "stopped"
  /** Exited without being asked (non-zero exit, signal, out of memory). */
  | "crashed"
  /** Sent an invalid message and was killed. */
  | "protocolError";

/** What a host needs to load a plugin. `location` comes from `PluginDiscovery`, opaque here. */
export interface PluginHostSpec {
  readonly pluginId: string;
  readonly version: string;
  readonly location: string;
  /** Server entry relative to `location`. */
  readonly serverEntry: string;
  readonly runtime: "js" | "wasm";
}

/** The plugin's answer to the host's `hello` (ADR-0020), as the adapter validated it. */
export interface PluginHelloAnswer {
  /** SDK version the plugin was built against. */
  readonly sdkVersion: string;
  readonly requires: readonly string[];
  readonly uses: readonly string[];
}

/**
 * A call into plugin code (a guest export of the plugin runtime interface, ADR-0023). Only the
 * exports the core uses so far are listed; the adapter maps them to and from the runtime messages.
 */
export type PluginGuestCall =
  | { readonly method: "lifecycle.activate"; readonly event: string }
  | {
      readonly method: "commands.invoke";
      readonly commandId: string;
      readonly context: PluginCommandContext;
    }
  /**
   * Opens mount `mount.id` of the plugin's VFS provider `providerId` (the id from the manifest,
   * without the plugin id). Until `vfs.close`, the host serves the plugin's `source.read` of that
   * mount from `mount.source`.
   */
  | {
      readonly method: "vfs.open";
      readonly mount: MountHandle;
      readonly providerId: string;
      readonly sourceName: EntryName;
      readonly sourceSize: number;
    }
  | { readonly method: "vfs.stat"; readonly mount: MountHandle; readonly path: readonly EntryName[] }
  | {
      readonly method: "vfs.listDir";
      readonly mount: MountHandle;
      readonly path: readonly EntryName[];
      readonly cursor?: string;
    }
  /** The file's bytes arrive on a binary stream; the result is readable after the call returned. */
  | {
      readonly method: "vfs.read";
      readonly mount: MountHandle;
      readonly path: readonly EntryName[];
      readonly range?: ByteRange;
    }
  | { readonly method: "vfs.close"; readonly mount: MountHandle }
  /** Values of the plugin's column `columnId` (its full manifest id) for these entries, in order. */
  | {
      readonly method: "columns.compute";
      readonly columnId: string;
      readonly entries: readonly PluginColumnEntry[];
    }
  /**
   * A rendition of a file (ADR-0034). While the call runs, the process serves the plugin's
   * `source.read` of `source.id` from `source.source`, like a mount's.
   */
  | {
      readonly method: "renditions.render";
      readonly renditionId: string;
      readonly source: MountHandle;
      readonly sourceName: EntryName;
      readonly sourceSize: number;
      readonly maxEdge: number;
      readonly formats: readonly RenditionFormat[];
    };

/** A plugin's rendition: the image's bytes on a stream, and what the plugin says about it. */
export interface PluginRendition {
  readonly format: RenditionFormat;
  readonly width: number;
  readonly height: number;
  /** The source image's own size, when the plugin read it. */
  readonly sourceSize?: PixelSize;
  readonly placeholder?: { readonly format: string; readonly value: string };
  readonly bytes: ByteSource;
}

/** An entry a plugin column is computed for. */
export interface PluginColumnEntry {
  readonly path: VfsPath;
  readonly kind: EntryKind;
  readonly size?: number;
  readonly mtimeMs?: number;
}

/** What each guest call answers. */
export interface PluginGuestResults {
  readonly "lifecycle.activate": undefined;
  readonly "commands.invoke": PluginAction;
  readonly "vfs.open": undefined;
  readonly "vfs.stat": MountEntryInfo;
  readonly "vfs.listDir": MountPage;
  readonly "vfs.read": ByteSource;
  readonly "vfs.close": undefined;
  /** One JSON value per entry; the core checks them against the column's type. */
  readonly "columns.compute": readonly unknown[];
  readonly "renditions.render": PluginRendition;
}

export interface PluginHostCall<C extends PluginGuestCall = PluginGuestCall> {
  readonly pluginId: string;
  readonly call: C;
  /** Who the call acts for (ADR-0020); always the owner in v1. */
  readonly caller: { readonly userId: string; readonly displayName: string };
  readonly timeoutMs: number;
}

/** Events of the pool, already validated by the adapter. */
export type PluginHostEvent =
  | {
      readonly type: "log";
      readonly pluginId: string;
      readonly level: "debug" | "info" | "warn" | "error";
      readonly message: string;
    }
  /**
   * A host process ended. `pluginIds` lists every plugin it served at that moment, so a shared host
   * reports one crash for all of them. Emitted exactly once per host process.
   */
  | { readonly type: "exited"; readonly pluginIds: readonly string[]; readonly reason: PluginHostExitReason };

/**
 * Starts, calls and releases plugin hosts. Process mechanics only: when to activate, idle shutdown,
 * crash counting, backoff, capability checks and auto-disable belong to the application's
 * `PluginHostCoordinator` (ADR-0011, mirroring `JobCoordinator` and `WorkerPool` in ADR-0007).
 *
 * The coordinator thinks in plugins, never in processes: whether one host serves one plugin or
 * several is this adapter's decision, invisible to the coordinator.
 *
 * Promises:
 * - Hosts run with the Node permission model: read access to the host's own code and the plugin's
 *   folder only; no network (a plugin's HTTP goes through the core: a task's `http.fetch` is made
 *   by its worker against the manifest's `permissions.network`), no writes, child processes or
 *   workers.
 * - Every message from a host is validated; an invalid one kills the host (`protocolError`).
 * - Calls never throw. A call that gets no answer within `timeoutMs` fails with `PLUGIN_ERROR` and
 *   `details.reason: "timeout"`; a crash during a call or an invalid result fails with
 *   `PLUGIN_ERROR` too. The host is not stopped by a timeout; the coordinator decides.
 */
export interface PluginHostPool {
  /** Receives events of every host. Set once by the coordinator. */
  onEvent(listener: (event: PluginHostEvent) => void): void;

  /**
   * Loads the plugin into a host (starting one when needed), exchanges `hello` and `helloReply`,
   * and answers the plugin's reply. The plugin's own `activate` is the coordinator's next call.
   * Errors: `PLUGIN_ERROR` when the host cannot start, the plugin cannot be loaded or the handshake
   * fails or times out (`details.reason`); no host keeps running for the plugin then, and no
   * `exited` event is needed to learn about it.
   */
  activate(spec: PluginHostSpec): Promise<Result<PluginHelloAnswer, DomainError>>;

  /**
   * Calls a guest export of an active plugin; the answer is validated and mapped to core types
   * (an invalid one fails with `PLUGIN_ERROR`). While a call runs, the plugin's host imports `log`,
   * `kv` and `settings` are served for it; the others answer `unsupported` in a plugin host.
   */
  call<C extends PluginGuestCall>(
    request: PluginHostCall<C>,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>>;

  /**
   * Deactivates one plugin (disable, idle shutdown). A host that serves no plugin any more is asked
   * to end and is killed when it does not within a grace period; other plugins of a shared host keep
   * running. Resolves when the plugin is unloaded.
   */
  release(pluginId: string): Promise<void>;

  /**
   * The resident set size in bytes of the process serving the plugin, read now; `undefined` when
   * it is not known (no host runs for it, or the platform gives no reading). Never throws.
   */
  memoryUsage(pluginId: string): Promise<number | undefined>;

  /** Kills the host of a plugin at once (it hung). Resolves when it has exited. */
  kill(pluginId: string): Promise<void>;

  /** Stops every host. Called once at shutdown. */
  stopAll(): Promise<void>;
}
