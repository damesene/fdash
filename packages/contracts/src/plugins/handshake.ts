import { z } from "zod";

/**
 * Forward compatibility between fdash and plugins (D3, ADR-0020).
 *
 * At plugin activation in a host and at the start of every plugin task or operation in a sandbox,
 * the host sends `hello` (its fdash version, the SDK versions it implements, its capabilities) and
 * the plugin answers with the SDK version it was built against and the capabilities it needs or can
 * use. A missing required capability stops the plugin with a clear message instead of failing
 * later. New features are added as new capabilities; existing calls never change shape within an
 * SDK major version. The SDK stays `experimental` until fdash v1.
 */

/** Capabilities a host can offer. Append only; never rename or reuse a name. */
export const PLUGIN_CAPABILITIES = [
  "commands",
  "columns",
  "tasks",
  "kv.global",
  "kv.user",
  "vfs.provider",
  "operation.streams",
  "frame.v1",
] as const;

export const PluginCapabilitySchema = z.enum(PLUGIN_CAPABILITIES);

export const PluginHostHelloSchema = z.strictObject({
  type: z.literal("hello"),
  /** fdash build, for messages and diagnostics only. */
  hostVersion: z.string().min(1),
  /** SDK versions (semver) whose API this host implements, newest first. */
  sdkVersions: z.array(z.string().min(1)).min(1),
  capabilities: z.array(PluginCapabilitySchema),
});

export const PluginHelloReplySchema = z.strictObject({
  type: z.literal("helloReply"),
  /** SDK version the plugin was built against. */
  sdkVersion: z.string().min(1),
  /** Without these the plugin cannot work; the host refuses to activate it. */
  requires: z.array(z.string().min(1)),
  /** Used when present; the plugin degrades without them. */
  uses: z.array(z.string().min(1)),
});

/** Whether a plugin can run on a host, and why not. Unknown capability names count as missing. */
export function missingCapabilities(
  host: { readonly capabilities: readonly string[] },
  plugin: { readonly requires: readonly string[] },
): readonly string[] {
  return plugin.requires.filter((capability) => !host.capabilities.includes(capability));
}

/**
 * Who a plugin call acts for. Every call from the core to plugin code carries it (D3), so per-user
 * behaviour and `user`-scoped storage work once fdash has users; in v1 it is always the owner.
 */
export const PluginCallerSchema = z.strictObject({
  userId: z.string().min(1),
  displayName: z.string(),
});

/**
 * Scopes of the plugin key-value store: `global` is shared by all users of the instance, `user`
 * belongs to the caller (`plugin_kv.owner_id`). v1 has one user, `owner`.
 */
export const PluginKvScopeSchema = z.enum(["global", "user"]);

export type PluginCapability = z.infer<typeof PluginCapabilitySchema>;
export type PluginHostHello = z.infer<typeof PluginHostHelloSchema>;
export type PluginHelloReply = z.infer<typeof PluginHelloReplySchema>;
export type PluginCaller = z.infer<typeof PluginCallerSchema>;
export type PluginKvScope = z.infer<typeof PluginKvScopeSchema>;
