# ADR-0020: Plugin SDK compatibility: handshake, capabilities, caller identity, KV scopes

- **Status:** Accepted (owner decision D3, 2026-12-19)
- **Date:** 2026-12-19

## Context

Plugins are built separately against a published SDK. A newer fdash must keep running older plugins,
an older fdash must refuse a plugin that needs something it lacks with a clear message, and plugin
storage must be ready for several users.

## Decision

- **Handshake** (`contracts/src/plugins/handshake.ts`): when a plugin is activated in a host, and at
  the start of each plugin task or operation sandbox, the host sends `hello { hostVersion,
  sdkVersions[], capabilities[] }`; the plugin answers `helloReply { sdkVersion, requires[], uses[] }`.
  `missingCapabilities(host, plugin)` lists required capabilities the host does not offer (unknown
  names count as missing); any missing one stops the plugin with a clear message.
- **Capabilities** (`PLUGIN_CAPABILITIES`, append only, never renamed or reused): `commands`,
  `columns`, `tasks`, `kv.global`, `kv.user`, `vfs.provider`, `operation.streams`, `frame.v1`,
  `jobs.drafts` (SDK 0.2, ADR-0027: a command may create a job that waits for Start), and later
  ones as `PLUGIN_CAPABILITIES` lists them (`frame.viewer.showing`, SDK 0.4: a viewer page reports
  the file it shows; a frame host names the frame calls it answers in `init.capabilities`;
  `forms`, SDK 0.5: a command answers `open-form` and the answer runs its `submit-command`;
  `frame.v2`, frame protocol 2, M5-7). New features arrive as new capabilities; existing calls keep
  their shape within an SDK major version. A capability fdash stops offering stays in the list and
  is named in `WITHDRAWN_PLUGIN_CAPABILITIES` with its replacement (2026-12-22: `frame.v1`, replaced
  by `frame.v2`), so a plugin requiring it is refused at install and activation with a clear message.
- **Caller identity.** Every call from the core into plugin code carries `caller { userId,
  displayName }` (`PluginCallerSchema`) in its params, and the runtime context exposes it
  (`PluginOperationContext.user`). v1 always passes the owner.
- **KV scopes.** The plugin key-value store has scopes `global` (shared by the instance) and `user`
  (the caller's own). RPC methods from plugin to core: `kv.get`, `kv.set`, `kv.delete`, `kv.list`
  with `{ scope, key, value? }`. Storage: `plugin_kv` gains `scope` and `owner_id` (empty for
  `global`), primary key `(plugin_id, scope, owner_id, key)` (brief 10.3).
- **Stability.** `@fdash-app/plugin-sdk` is `0.x` and `PLUGIN_API_STABILITY = "experimental"` until fdash
  v1; until then a minor version may change calls. `PLUGIN_API_VERSION` is `0.1.0`.
- File content in plugin RPC is never inline: `vfs.read` and `source.read` return a `streamId` for a
  binary stream (ADR-0014).

## Alternatives considered

- SDK semver range only (brief 8.9): says nothing about optional features of a host build, and a
  failure shows up only when the missing call is made.
- Feature detection by probing calls: errors at run time instead of at activation.
- Per-user KV added later: changes the table key and the meaning of stored values; cheap now.

## Consequences

- The `PluginKvStore` port must be extended with scope and owner when the SQLite adapter is written
  (M5); today it still has the M0 shape `(pluginId, key)`.
- Plugins built for a newer SDK minor version run on an older host as long as their `requires` are
  satisfied.
