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

## Amendment 2026-12-25: plugins depend on the version of the API

Owner's decision. The API is the only guarantee for plugins. An SDK helps to develop against one version of it and has a
version of its own. The version of fdash plays no part: every change that affects plugins raises the version of the API.

- **Names.** The manifest field `sdk` is now `api`. There is no alias, as nothing is
  released. The handshake carries `apiVersions` and `apiVersion`. `PLUGIN_API_VERSION` is the
  one constant (it replaces `PLUGIN_RUNTIME_VERSION`), `PLUGIN_API_VERSIONS` the list a host implements.
- **SDKs.** `@fdash-app/plugin-sdk` and the crate `fdash-plugin-sdk` name the API version they are made for in their
  own `PLUGIN_API_VERSION` (tested against the WIT). Nothing ties the versions of the packages to it.
- **When it rises.** Before 1.0 a breaking change raises the minor, an addition and a fix a plugin can notice raise the
  patch. From 1.0 on: major, minor, patch. In the WIT a new function or interface is an addition. A
  changed type is judged by who sends it (ADR-0048): what only plugins send may get a new case or value or an optional
  field, what only fdash sends an optional field; anything else is breaking. Tried on 2026-12-25: a component and a
  JavaScript plugin for 0.6.0 passed their cases on a core with a new first case in `operation` and new optional fields
  in `plan` and `entry`, because the types stand in the component and the host converts by name.
- **What cannot grow within a line.** The interface `bytes` is linked with types of the host (ADR-0042), so a component
  does not load when `error-code`, or another type `bytes` uses, differs in any way: a new error code is a new line. A
  later case that is worth telling apart can go into `details` of `plugin-error` at any time, beside the nearest code. A
  type that goes both ways (`entry`, `vfs-path`) may get an optional field, but no new case or value. In a type that
  plugins receive and send back (`vfs-path`, `mount-step`) such a field never changes which item is meant, because a
  component built earlier drops it.
- **What runs.** A plugin runs when the host has the version it was built for or a newer one of the same line (`^`). A
  newer patch is refused as well, because it may use an addition the host lacks. One rule (`runs_on`,
  `api_version.rs`) serves the handshake, the start of a component and its install.
- **Components.** wasmtime would also match an import with any patch of its line, newer ones too, so the host checks the
  versions first and links its functions under the names the component carries. The install reads those names from the file (`wasmparser`), because a range is only what the author promises.
- **Older lines.** `PLUGIN_API_VERSIONS` is 0.6.0 alone: the renamed fields break what was made for 0.1 to 0.5. An older
  line may join the list later while JavaScript plugins made for it run unchanged. For a component only the newest counts:
  that is a rule of the host (`api_versions_for`, `ComponentApi`), not a limit of the format. With both opened, a
  component for 0.6.0 passed its cases on a core with 0.7.0 whose types had only grown. Whoever lists a second line decides then
  whether to open them; `plugin-versions.conformance.ts` fails until its components run or its folder is gone.
- **Capabilities** stay for what a host may lack or switch off.

This replaces "SDK major version" above, and the last consequence: a plugin built for a newer version does not run on an
older host.

Considered: an addition raises the minor before 1.0. Then each addition starts a new line, every `^0.6.0` ends and every
component must be built again although nothing it uses has changed.
