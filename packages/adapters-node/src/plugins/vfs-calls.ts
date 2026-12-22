import {
  MOUNT_CLOSED_REASON,
  type MountEntryInfo,
  type MountPage,
  type PluginGuestCall,
  type PluginGuestResults,
} from "@fdash-app/application";
import type { pluginRuntime } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { PluginHostProcess } from "./plugin-host-process.ts";
import { fromRuntimeSegment, toRuntimeSegment } from "./runtime-mapping.ts";
import { streamBytes } from "./stream-bytes.ts";

type VfsCall = Extract<PluginGuestCall, { method: `vfs.${string}` }>;
type Caller = { readonly userId: string; readonly displayName: string };

/** Whether a guest call is one of the VFS provider calls. */
export function isVfsCall(call: PluginGuestCall): call is VfsCall {
  return call.method.startsWith("vfs.");
}

/**
 * A VFS provider call (WIT `vfs`) on a plugin process: the plugin host for browsing, a job's
 * sandbox for copying out. The process serves `source.read` of a mount from `vfs.open` until
 * `vfs.close`; a call on a mount the process does not have open (it was restarted) fails with
 * reason `mountClosed` without reaching the plugin, so the caller opens the mount again. Results are
 * checked with the domain's name rules; a `vfs.read` result is the plugin's stream.
 */
export async function callVfs<C extends VfsCall>(
  host: PluginHostProcess,
  call: C,
  caller: Caller,
  timeoutMs: number | undefined,
): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
  return (await dispatch(host, call, caller, timeoutMs)) as Result<
    PluginGuestResults[C["method"]],
    DomainError
  >;
}

async function dispatch(
  host: PluginHostProcess,
  call: VfsCall,
  caller: Caller,
  timeoutMs: number | undefined,
): Promise<Result<unknown, DomainError>> {
  const info = (id: number) => ({ id, caller });
  const mount = call.mount.id;
  if (call.method === "vfs.open") {
    host.rememberMount(mount, call.mount.source);
    const request: pluginRuntime.MountRequest = {
      mount,
      providerId: call.providerId,
      sourceName: toRuntimeSegment(call.sourceName),
      sourceSize: call.sourceSize,
    };
    const opened = await host.call("vfs.open", (id) => ({ call: info(id), request }), caller, timeoutMs);
    if (!opened.ok) host.forgetMount(mount);
    return opened.ok ? ok(undefined) : opened;
  }
  if (!host.hasMount(mount)) {
    if (call.method === "vfs.close") return ok(undefined);
    return err(
      domainError("PLUGIN_ERROR", "The mount is not open in the plugin process", {
        pluginId: host.pluginId,
        reason: MOUNT_CLOSED_REASON,
      }),
    );
  }
  switch (call.method) {
    case "vfs.stat": {
      const path = call.path.map(toRuntimeSegment);
      const entry = await host.call("vfs.stat", (id) => ({ call: info(id), mount, path }), caller, timeoutMs);
      return entry.ok ? entryInfo(entry.value as pluginRuntime.Entry, host.pluginId) : entry;
    }
    case "vfs.listDir": {
      const path = call.path.map(toRuntimeSegment);
      const params = (id: number) => ({
        call: info(id),
        mount,
        path,
        ...(call.cursor === undefined ? {} : { cursor: call.cursor }),
      });
      const listing = await host.call("vfs.listDir", params, caller, timeoutMs);
      return listing.ok ? page(listing.value as pluginRuntime.Listing, host.pluginId) : listing;
    }
    case "vfs.read": {
      const path = call.path.map(toRuntimeSegment);
      const start = call.range?.start ?? 0;
      const end = call.range?.end;
      const params = (id: number) => ({
        call: info(id),
        mount,
        path,
        ...(start === 0 ? {} : { offset: start }),
        ...(end === undefined ? {} : { length: Math.max(0, end - start) }),
      });
      const stream = await host.call("vfs.read", params, caller, timeoutMs, true);
      return stream.ok ? ok(streamBytes(stream.value as never, host.pluginId)) : stream;
    }
    case "vfs.close": {
      host.forgetMount(mount);
      await host.call("vfs.close", (id) => ({ call: info(id), mount }), caller, timeoutMs);
      return ok(undefined);
    }
  }
}

function page(listing: pluginRuntime.Listing, pluginId: string): Result<MountPage, DomainError> {
  const entries: MountEntryInfo[] = [];
  for (const entry of listing.entries) {
    const mapped = entryInfo(entry, pluginId);
    if (!mapped.ok) return mapped;
    entries.push(mapped.value);
  }
  return ok(listing.cursor === undefined ? { entries } : { entries, cursor: listing.cursor });
}

function entryInfo(entry: pluginRuntime.Entry, pluginId: string): Result<MountEntryInfo, DomainError> {
  const name = fromRuntimeSegment(entry.name);
  if (!name.ok) {
    return err(
      domainError("PLUGIN_ERROR", `The plugin answered an invalid name: ${name.error.message}`, { pluginId }),
    );
  }
  return ok({
    name: name.value,
    kind: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    ...(entry.mtimeMs === undefined ? {} : { mtimeMs: entry.mtimeMs }),
    ...(entry.childCount === undefined ? {} : { childCount: entry.childCount }),
  });
}
