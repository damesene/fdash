# Writing fdash plugins

A plugin adds commands, file types, viewers, archive formats and long-running tasks to fdash
without changing fdash. It is a folder with a `manifest.json`, optional server code (one ES module
built with `@fdash-app/plugin-sdk`, or a WebAssembly component) and optional HTML pages. This guide goes from an empty folder to an
installed plugin and then describes every part. It matches plugin API 0.6.1.

Plugins run in their own processes and never change files themselves: they return plans that fdash
previews, checks and runs. Process isolation is not a security sandbox, so fdash installs only
plugins its owner trusts (brief 8.8).

## Contents

- [From zero to an installed plugin](#from-zero-to-an-installed-plugin)
- [Where plugin code runs](#where-plugin-code-runs)
- [The package](#the-package)
- [Manifest reference](#manifest-reference)
- [Capabilities](#capabilities)
- [Server code](#server-code)
- [Commands and actions](#commands-and-actions)
- [Columns](#columns)
- [Tasks](#tasks)
- [Plans and plan operations](#plans-and-plan-operations)
- [Plugin operations and the download role](#plugin-operations-and-the-download-role)
- [VFS providers](#vfs-providers)
- [HTTP and the network allowlist](#http-and-the-network-allowlist)
- [Viewers and frame pages](#viewers-and-frame-pages)
- [Pages in tabs](#pages-in-tabs)
- [Described screens](#described-screens)
- [WebAssembly plugins](#webassembly-plugins)
- [Testing with the harness](#testing-with-the-harness)
- [Building, packaging and installing](#building-packaging-and-installing)
- [Versioning and compatibility](#versioning-and-compatibility)
- [Not available yet](#not-available-yet)

## From zero to an installed plugin

1. Copy `templates/plugin` from the fdash repository to a folder of your own. It holds a working
   plugin, "Word count": a command, a task that returns a report and a viewer page.
2. In its `package.json`, set the SDK dependency to the version you build against:
   `"@fdash-app/plugin-sdk": "^0.6.1"` (inside the fdash repository it reads `workspace:^`).
3. Choose a plugin id (lower case letters, digits and `-`, at most 64 characters) and replace
   `word-count` with it in `manifest.json`, in the command and viewer ids and in `src/`.
4. Install and check: `npm install`, `npm test` (the contract test), `npm run typecheck`.
5. Build and pack: `npm run build`, then `npm run package`, which writes
   `<id>-<version>.fdplug`.
6. In fdash open the settings, then "Plugins…", choose "Install from file…" and pick the file. fdash
   shows the permissions the manifest asks for and the trust statement; confirm with "Install",
   then restart fdash from the notice. The plugin is active after the restart.

The commands work with pnpm and yarn too. Upgrading is the same with a higher `version`; removing
is on the same page (keep or delete the plugin's data). Install, upgrade and removal take effect
at the next start (brief 8.4); enabling and disabling take effect at once.

## Where plugin code runs

| Code                              | Runs in                                                            | Gets                                                            |
| --------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------- |
| Manifest                          | read by the server, no code                                        | static contributions: commands, viewers, file types, operations |
| Command handlers, VFS browsing    | the plugin host, one Node process per plugin, started on first use | a 5 s budget per call; stopped after 5 idle minutes             |
| Tasks                             | a sandbox process of a job worker (`pluginTask` job)               | read-only files, HTTP to allowlisted hosts, progress, questions |
| Operations, copying out of mounts | a sandbox process of a job worker (`plan` job)                     | its inputs as streams, its declared outputs as streams          |
| Pages (viewers)                   | a sandboxed iframe in the browser (`sandbox="allow-scripts"`)      | messages to fdash through `@fdash-app/plugin-sdk/web` only      |

The host and the sandboxes run under the Node permission model: read access to the plugin's own
folder, no writes, no network, no child processes. "No network" holds whatever the manifest's
`permissions.network` lists: a task reaches those hosts only through `t.http`, whose requests its
job worker makes. Each process also runs under a heap limit (`plugins.maxHeapMegabytes` in
`fdash.toml`, default 256 MiB); a plugin that allocates past it ends as crashed (a host counts a
failure, a task or operation fails its job). WebAssembly linear memory is not part of that limit; fdash
limits it for a WebAssembly plugin with `plugins.maxWasmMegabytes` (default 512 MiB).
A plugin host whose resident memory (heap, WebAssembly memory and buffers together) is above
`plugins.recycleAboveMegabytes` (default 600 MiB) once its calls have ended is stopped and started
afresh before the next call, never during one; this is not counted as a failure.
A plugin reads files only through fdash and writes only by returning plans or through an
operation's declared outputs. A WebAssembly plugin
runs in the same processes with the same limits (see [WebAssembly plugins](#webassembly-plugins)).

### What a plugin's process can do

The limits above are Node's permission model, and Node calls it a seat belt, not a boundary against
hostile code. A JavaScript plugin runs with the rights of the user fdash runs as, so **install only
plugins you trust**.

- Node: plugins need Node 26.15.0 or newer. On an older one, whose permission model has known gaps, the host loads
  no plugin and says so.
- SQLite: there is no `node:sqlite` in a plugin's process, not even for a database in memory
  (`ERR_UNKNOWN_BUILTIN_MODULE`). Until Node 26.15.1 it opened any file past the permission model. Keep data with
  `ctx.kv` instead.
- What the permission model does not cover, fdash takes away before a plugin is loaded; a call throws an error
  with the code `ERR_ACCESS_DENIED`:
  - signals: `process.kill` and what lies under it (`process._kill`, `process._debugProcess`), and
    `os.setPriority`. `process.exit` still ends the plugin's own process;
  - `v8.setFlagsFromString`, because some flags make V8 write files wherever they say;
  - `process.binding` and `process._linkedBinding`, which lead to Node's own native modules and to those somebody
    linked into the Node that runs plugins.

  This is hardening inside the JavaScript realm the plugin shares with its host, no security boundary: it stops a
  plugin that tries, not one that finds a flaw in Node or V8.
- A worker thread has a `process` of its own, with all of these but the V8 flags, so no plugin may start one
  (Node's `--allow-worker` is given to none).
- A link inside a plugin's folder is followed when the plugin reads it, wherever it leads. A plugin cannot
  create one, and fdash refuses packages with links, so only a link you put there yourself matters.
- A WebAssembly plugin has none of these calls: it reaches only what it imports, the host interfaces of
  `fdash:plugin`.

## The package

```
<id>/
  manifest.json
  dist/server.js     server code, one ES module (manifest entry.server), the SDK bundled in
  dist/plugin.wasm   or server code as a WebAssembly component (entry.runtime "wasm")
  dist/ui/           built pages (manifest viewers[].page, pages[].page)
  icons/             SVG icons named by the manifest
  assets/            anything else the plugin reads from its folder
  README.md
  LICENSE
```

A `.fdplug` file is a zip of this folder (the manifest may also sit at the top of the zip). fdash goes by the content:
a file with another name, such as `.zip`, installs as well.
fdash accepts at most 64 MiB, 10,000 entries and 256 MiB unpacked; no links, no encryption, no
Zip64. Paths in the manifest are relative to the folder, use `/`, and may not contain `..`.

## Manifest reference

Every field of `manifest.json`. The schema is `PluginManifestSchema` in `@fdash-app/contracts`
(`packages/contracts/src/plugins/manifest.ts`); a test keeps this table equal to it. Unknown
fields are refused unless their name starts with `x-`. "Required: yes" means the field has no
default; arrays default to empty.

| Field                                              | Required | Meaning                                                                                                                                                                                                                                            |
| -------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifestVersion`                                  |          | Format of the manifest, `1` (default). A newer format than fdash knows is refused with a clear message.                                                                                                                                            |
| `id`                                               | yes      | Plugin id: `^[a-z0-9][a-z0-9-]{0,63}$`. Also the folder name and the prefix of contribution ids. Built-in ids cannot be installed.                                                                                                                 |
| `name`                                             | yes      | Name shown in fdash.                                                                                                                                                                                                                               |
| `version`                                          | yes      | Semantic version of the plugin (`1.2.0`). An upgrade needs a different version.                                                                                                                                                                    |
| `api`                                              | yes      | Versions of the plugin API the plugin works with, as an npm range (`^0.6.1`, `>=0.6.1 <0.8.0`). Checked at install and at every start.                                                                                                             |
| `description`                                      |          | One or two sentences, shown on the plugins page and in the install dialog.                                                                                                                                                                         |
| `entry`                                            |          | Server code.                                                                                                                                                                                                                                       |
| `entry.server`                                     |          | The server module, relative (`dist/server.js`); `.js`, `.mjs` or `.wasm`. Without it the plugin is declarative only.                                                                                                                               |
| `entry.runtime`                                    |          | `js` (default) or `wasm` (a WebAssembly component, see [WebAssembly plugins](#webassembly-plugins)).                                                                                                                                               |
| `capabilities`                                     |          | What the plugin needs from fdash ([Capabilities](#capabilities)).                                                                                                                                                                                  |
| `capabilities.requires`                            |          | Capabilities it cannot work without; a plugin missing one is not started and shows why.                                                                                                                                                            |
| `capabilities.uses`                                |          | Capabilities it uses when fdash offers them.                                                                                                                                                                                                       |
| `activation`                                       |          | Events that start the plugin host: `onCommand:<id>`, `onColumn:<id>`, `onVfsProvider:<id>`, `onRendition:<id>`. Informative: any call starts it.                                                                                                   |
| `permissions`                                      |          | What the owner grants; shown before installing.                                                                                                                                                                                                    |
| `permissions.fs`                                   |          | `none` (default) or `read`: whether tasks and pages may read files.                                                                                                                                                                                |
| `permissions.network`                              |          | Hosts tasks may reach: `api.example.org`, `api.example.org:8443`, `*.example.org` (subdomains only).                                                                                                                                               |
| `contributes`                                      |          | What the plugin adds to fdash.                                                                                                                                                                                                                     |
| `contributes.commands`                             |          | Commands in menus, the palette and the action bar.                                                                                                                                                                                                 |
| `contributes.commands[].id`                        | yes      | `<plugin id>.<name>` (`word-count.count`).                                                                                                                                                                                                         |
| `contributes.commands[].title`                     | yes      | Menu text.                                                                                                                                                                                                                                         |
| `contributes.commands[].placements`                | yes      | At least one of `contextMenu`, `toolbar`, `actionDialog`, `palette`. On phones plugin commands are under More.                                                                                                                                     |
| `contributes.commands[].when`                      |          | When clause: where the command shows ([When clauses](#when-clauses)).                                                                                                                                                                              |
| `contributes.commands[].icon`                      |          | SVG icon in the plugin folder (`icons/count.svg`), sanitised when the plugin loads, drawn in the colour of the text.                                                                                                                               |
| `contributes.commands[].variants`                  |          | Up to 8 alternative titles and icons; the first whose `when` holds wins.                                                                                                                                                                           |
| `contributes.commands[].variants[].when`           | yes      | When clause of the variant.                                                                                                                                                                                                                        |
| `contributes.commands[].variants[].title`          |          | Title while it holds.                                                                                                                                                                                                                              |
| `contributes.commands[].variants[].icon`           |          | Icon while it holds.                                                                                                                                                                                                                               |
| `contributes.commands[].keys`                      |          | Recommended key chords in canonical form (`Ctrl+Alt+F5`: Ctrl, Alt, Shift, Meta, then the key). Taken only when free; the user can remap them.                                                                                                     |
| `contributes.commands[].category`                  |          | Menu category id shared between plugins (`archive`, `checksum` or your own); commands of a category share a submenu.                                                                                                                               |
| `contributes.commands[].page`                      |          | Id of one of the plugin's `pages`: the command opens it in a tab, and the server code is not asked.                                                                                                                                                |
| `contributes.categories`                           |          | Titles and icons of your own categories.                                                                                                                                                                                                           |
| `contributes.categories[].id`                      | yes      | Category id (same rule as a plugin id, not prefixed).                                                                                                                                                                                              |
| `contributes.categories[].title`                   | yes      | Submenu title. A well-known category keeps fdash's title.                                                                                                                                                                                          |
| `contributes.categories[].icon`                    |          | SVG icon of the submenu.                                                                                                                                                                                                                           |
| `contributes.columns`                              |          | Columns of the details list, computed by `columns` handlers (plugin API 0.5) for the rows shown.                                                                                                                                                   |
| `contributes.columns[].id`                         | yes      | `<plugin id>.<name>`.                                                                                                                                                                                                                              |
| `contributes.columns[].title`                      | yes      | Column header.                                                                                                                                                                                                                                     |
| `contributes.columns[].type`                       | yes      | `text`, `number`, `date` or `badge`.                                                                                                                                                                                                               |
| `contributes.forms`                                |          | Forms a command opens by id. Declared and validated; not shown yet.                                                                                                                                                                                |
| `contributes.forms[].id`                           | yes      | `<plugin id>.<name>`.                                                                                                                                                                                                                              |
| `contributes.forms[].title`                        | yes      | Form title.                                                                                                                                                                                                                                        |
| `contributes.forms[].schema`                       | yes      | The form as a [form schema](#form-schemas).                                                                                                                                                                                                        |
| `contributes.reports`                              |          | Named report shapes. Declared and validated; tasks return reports inline today.                                                                                                                                                                    |
| `contributes.reports[].id`                         | yes      | `<plugin id>.<name>`.                                                                                                                                                                                                                              |
| `contributes.reports[].title`                      | yes      | Report title.                                                                                                                                                                                                                                      |
| `contributes.reports[].columns`                    | yes      | At least one column.                                                                                                                                                                                                                               |
| `contributes.reports[].columns[].id`               | yes      | Key of the column in each row (`^[A-Za-z_][A-Za-z0-9_]{0,63}$`).                                                                                                                                                                                   |
| `contributes.reports[].columns[].title`            | yes      | Column header.                                                                                                                                                                                                                                     |
| `contributes.reports[].columns[].type`             | yes      | `text`, `number`, `date`, `badge` or `path`.                                                                                                                                                                                                       |
| `contributes.fileTypes`                            |          | File types with icons; ids are shared between plugins, so a viewer can open a type another plugin declares.                                                                                                                                        |
| `contributes.fileTypes[].id`                       | yes      | Type id (`text`, `image`), not prefixed.                                                                                                                                                                                                           |
| `contributes.fileTypes[].title`                    | yes      | Name shown in fdash.                                                                                                                                                                                                                               |
| `contributes.fileTypes[].extensions`               |          | Lower-case extensions with the dot (`.tar.gz` allowed). At least one extension or MIME type.                                                                                                                                                       |
| `contributes.fileTypes[].mimeTypes`                |          | MIME types, `image/*` allowed.                                                                                                                                                                                                                     |
| `contributes.fileTypes[].icon`                     | yes      | SVG icon, drawn as a mask in the colour of files.                                                                                                                                                                                                  |
| `contributes.fileTypes[].badge`                    |          | Up to 4 characters over the icon.                                                                                                                                                                                                                  |
| `contributes.fileTypes[].content`                  |          | Content rules (ADR-0034): what the first 8 KiB of a file look like, for names without an extension or with one several types claim, and when a file is opened or shown in Info (then other types' magic rules too, so a wrong extension is found). |
| `contributes.fileTypes[].content[].magic`          |          | Bytes at offsets that must all match (1 to 8 signatures); exactly one of `magic` and `text`.                                                                                                                                                       |
| `contributes.fileTypes[].content[].magic[].offset` | yes      | Byte offset; the signature must end within the first 8 KiB.                                                                                                                                                                                        |
| `contributes.fileTypes[].content[].magic[].hex`    | yes      | Lower-case hex bytes.                                                                                                                                                                                                                              |
| `contributes.fileTypes[].content[].text`           |          | `true`: matches text (no NUL bytes, almost no control characters).                                                                                                                                                                                 |
| `contributes.fileTypes[].content[].priority`       |          | 0 to 100, default 50: the highest matching rule wins, then the longest magic.                                                                                                                                                                      |
| `contributes.vfsProviders`                         |          | Files opened as read-only folders (archives).                                                                                                                                                                                                      |
| `contributes.vfsProviders[].id`                    | yes      | Provider id, not prefixed (fdash joins it as `<plugin>.<id>`); the key in `definePlugin({ vfsProviders })`.                                                                                                                                        |
| `contributes.vfsProviders[].label`                 | yes      | Name in "Open as".                                                                                                                                                                                                                                 |
| `contributes.vfsProviders[].extensions`            | yes      | Extensions Enter opens.                                                                                                                                                                                                                            |
| `contributes.vfsProviders[].signatures`            |          | Magic bytes; when declared, one must match too. A match with another extension is offered under "Open as".                                                                                                                                         |
| `contributes.vfsProviders[].signatures[].offset`   | yes      | Byte offset, 0 to 65536.                                                                                                                                                                                                                           |
| `contributes.vfsProviders[].signatures[].hex`      | yes      | Lower-case hex bytes (`504b0304`).                                                                                                                                                                                                                 |
| `contributes.operations`                           |          | Work a plan runs as a `pluginOperation` step (pack, unpack).                                                                                                                                                                                       |
| `contributes.operations[].id`                      | yes      | Operation id, not prefixed; the key in `definePlugin({ operations })`.                                                                                                                                                                             |
| `contributes.operations[].title`                   | yes      | Shown in the plan preview and the jobs list.                                                                                                                                                                                                       |
| `contributes.operations[].output`                  | yes      | `file` (each output is one file written exactly) or `directory` (the operation fills a folder).                                                                                                                                                    |
| `contributes.operations[].form`                    |          | Options as a [form schema](#form-schemas).                                                                                                                                                                                                         |
| `contributes.operations[].download`                |          | The download role ([below](#plugin-operations-and-the-download-role)); only with `output: "file"`.                                                                                                                                                 |
| `contributes.operations[].download.label`          | yes      | Format name in "Download as…" (`Zip`).                                                                                                                                                                                                             |
| `contributes.operations[].download.extension`      | yes      | Extension of the downloaded file (`.zip`).                                                                                                                                                                                                         |
| `contributes.operations[].download.mime`           | yes      | Its MIME type.                                                                                                                                                                                                                                     |
| `contributes.viewers`                              |          | Pages that show a file (F3, "Open with…").                                                                                                                                                                                                         |
| `contributes.viewers[].id`                         | yes      | `<plugin id>.<name>`.                                                                                                                                                                                                                              |
| `contributes.viewers[].title`                      | yes      | Name in "Open with…" and, after the file's, of its page's frame.                                                                                                                                                                                   |
| `contributes.viewers[].page`                       | yes      | The built HTML page (`dist/ui/index.html`).                                                                                                                                                                                                        |
| `contributes.viewers[].fileTypes`                  |          | File type ids it opens. Declare them: a file whose content tells another type than its name opens in the viewers of that type (without them, a viewer counts for the types its extensions belong to alone).                                        |
| `contributes.viewers[].extensions`                 |          | Extensions it opens.                                                                                                                                                                                                                               |
| `contributes.viewers[].mimeTypes`                  |          | MIME types it opens, `text/*` allowed.                                                                                                                                                                                                             |
| `contributes.viewers[].mobile`                     | yes      | Whether the page works on touch screens; `false` hides it on phones.                                                                                                                                                                               |
| `contributes.pages`                                |          | Pages that open in tabs of their own ([Pages in tabs](#pages-in-tabs)). They need the capability `frame.tab`.                                                                                                                                      |
| `contributes.pages[].id`                           | yes      | `<plugin id>.<name>`.                                                                                                                                                                                                                              |
| `contributes.pages[].title`                        | yes      | The name of the tab and of the page's frame.                                                                                                                                                                                                       |
| `contributes.pages[].page`                         | yes      | The built HTML page, in a folder of its own (`dist/ui/index.html`).                                                                                                                                                                                |
| `contributes.pages[].mobile`                       | yes      | Whether the page works on touch screens; `false` disables its commands there.                                                                                                                                                                      |
| `contributes.screens`                              |          | Screens that fdash draws from a description ([Described screens](#described-screens)). They need the capability `screens`.                                                                                                                         |
| `contributes.screens[].id`                         | yes      | `<plugin id>.<name>`; a command opens it with `page`.                                                                                                                                                                                              |
| `contributes.screens[].title`                      | yes      | The name of the tab.                                                                                                                                                                                                                               |
| `contributes.renditions`                           |          | Smaller images of files (thumbnails, previews; capability `renditions`, ADR-0034), made by `renditions` handlers.                                                                                                                                  |
| `contributes.renditions[].id`                      | yes      | Rendition id, not prefixed; the key in `definePlugin({ renditions })`.                                                                                                                                                                             |
| `contributes.renditions[].fileTypes`               |          | File type ids it renders (a type found by content counts too).                                                                                                                                                                                     |
| `contributes.renditions[].extensions`              |          | Extensions it renders.                                                                                                                                                                                                                             |
| `contributes.settings`                             |          | The plugin's settings as a [form schema](#form-schemas); `secret` strings are never sent back to the browser.                                                                                                                                      |

After the schema, fdash checks what relates fields to each other: contribution ids carry the
plugin id, ids are unique, the `api` range includes a version fdash implements, the required
capabilities are offered, every file the manifest names exists, an SVG icon is at most 8 KiB and safe after sanitising, and
when clauses parse. A plugin failing a check is listed as failed with the reason.

### Form schemas

Forms and settings are a JSON Schema subset: `{ "type": "object", "properties": { ... },
"required": [...] }` whose properties are `string` (with `enum`, `minLength`, `maxLength`,
`secret`), `number` or `integer` (`minimum`, `maximum`), `boolean`, or an `array` of strings (with
an optional `enum` of items); each with `title`, `description` and `default`. A string `enum`
may have `enumTitles`, the text shown for each value in the same order, so the stored value stays a
stable name (`medium`) while the form says "Medium". Nothing else
(nested objects, `$ref`, conditions) is accepted, so fdash can render and validate every form.

### Settings

A plugin with `contributes.settings` gets a "Settings…" button on the plugins page. fdash draws
the form from the schema, checks every change against it (`PATCH /plugins/:id/settings`, with a
revision) and stores the values in `<config>/plugin-data/<id>/settings.json`. A `secret` string
(an API key) is write-only: the browser only learns whether one is stored, and the settings page
can replace or remove it. The plugin reads its stored values, secrets included, with
`ctx.settings()`; a field never saved is absent, so the plugin applies its own default. The user may choose other values
for the phone, except of secrets, and each call gets those of the device it comes from (a task those of the device that
started it). So read them in every call and never keep them from one call for the next.

A page reads its plugin's settings with `page.settings()` (capability `frame.settings` in
`capabilities.uses`): the values of the fields that are not secret, as the settings page shows them
(a field never saved has its default); secrets never reach a page. fdash reads them while the page
loads, so the first call answers at once. Read them at start, and take a change made while the page is
open from `page.onContext`. It resolves `undefined` on an fdash without the capability.

A page changes them with `page.saveSettings({ wrap: true })` (plugin API 0.6.1, capability `frame.settings.set` in
`capabilities.uses`), for a switch in the viewer itself, say. Name only the fields to change; the answer is
all of them, as `page.settings()` gives them. A field that `contributes.settings` does not declare, a `secret` one or a
value the field does not take is refused with `VALIDATION_ERROR`, and then nothing changes. fdash tells every other open page
of the plugin, also in other windows and on other devices.

**One value for every device, and one for the phone.** The user can give any setting that is not secret another value on phones.
You declare one field and do nothing more: a page gets the values for the device it is on, what it saves on a phone holds
on phones and what it saves elsewhere holds everywhere the phone has no value of its own. Do not declare a second field
for small screens.

### When clauses

A small expression language over context keys, evaluated by fdash: `&& || !`, `== != < <= > >=`,
parentheses, strings, numbers, `true`, `false`, and `key in ['a', 'b']`. A comparison with an
unknown key is false. Keys (`WHEN_CONTEXT_KEYS`): `selectionCount`, `targetCount`, `targetKinds`,
`allFiles`, `allFolders`, `targetExtensions` (`.zip`; `""` for none), `hasListing` (the active
tab lists entries), `inFolder` (it lists a folder, not the roots), `inMount`,
`rootWritable`, `folderWritable`, `showHidden`, `sortKey`, `sortDescending`, `viewMode`,
`tabLocked`, `selectionMode`, `layout` (`dual`, `single`), `input` (`fine`, `coarse`), `host`
(`server`, `desktop`), `canOpenWithSystem`, `canRevealInOs`, `canDragOut`, `canUseSystemTrash`
(and the brief's names `selectionKinds`, `fileExtensions`, `pointer`). "Targets" are the marked
entries, else the entry under the cursor. Example: `"allFiles && targetExtensions in ['.zip']"`.

## Capabilities

Features of fdash a plugin relies on are named capabilities (ADR-0020). The manifest lists them
in `capabilities.requires` and `uses`, `definePlugin` repeats them (fdash compares the two in the
handshake), and a plugin requiring one fdash does not offer is not started; nor is one built
for a version of the plugin API that fdash does not have (see [Versioning](#versioning-and-compatibility)). The check is the
same for the plugin host, a task and an operation. New features arrive as new names; names are
never reused.

| Capability             | Needed for                                  |
| ---------------------- | ------------------------------------------- |
| `commands`             | command handlers                            |
| `tasks`                | tasks                                       |
| `files.read`           | `t.files` in tasks and operations           |
| `job.progress`         | `t.progress`                                |
| `job.ask`              | `t.ask`                                     |
| `settings.read`        | `ctx.settings()`                            |
| `kv.global`, `kv.user` | `ctx.kv` with the `global` or `user` scope  |
| `log`                  | `ctx.log`                                   |
| `http.fetch`           | `t.http` in tasks                           |
| `vfs.provider`         | VFS providers                               |
| `operation.streams`    | plugin operations                           |
| `operation.download`   | the download role of an operation           |
| `jobs.drafts`          | `actions.createDraft`                       |
| `frame.v2`             | pages, frame protocol 2                     |
| `frame.v1`             | withdrawn: frame protocol 1, use `frame.v2` |
| `frame.viewer.showing` | `page.showing(path)` in a viewer            |
| `frame.renditions`     | `page.rendition(path, edge)` in a viewer    |
| `forms`                | `actions.openForm` (plugin API 0.5)         |
| `columns`              | column values (plugin API 0.5)              |
| `renditions`           | rendition handlers (thumbnails, previews)   |
| `frame.settings`       | `page.settings()` in a page                 |
| `frame.settings.set`   | `page.saveSettings(values)` in a page       |
| `frame.text`           | `page.text(path)` in a viewer               |
| `frame.state`          | `page.saveState(state)` in a page           |
| `frame.tab`            | `contributes.pages`: pages in tabs          |
| `screens`              | `contributes.screens`: described screens    |
| `frame.drop`           | `page.onFilesDropped` in a page in a tab    |
| `frame.tasks`          | `page.startTask()`, `page.onJob()`          |
| `frame.kv`             | `page.kv` in a page                         |
| `plan.edit`            | the operation `editFile` (plugin API 0.6.1) |

### Renditions

A rendition is a smaller image of a file: a list thumbnail or a large preview (ADR-0034). A plugin
declares `contributes.renditions` and handles them in `definePlugin({ renditions })`:

```ts
renditions: {
  image: async (source, ask, ctx) => {
    const head = await source.read(0, 65_536); // read through fdash, any offset
    // ... decode, resize so the longer edge is at most ask.maxEdge, encode in ask.formats[0]
    return {
      format: "webp",
      width,
      height,
      sourceSize: { width: sourceWidth, height: sourceHeight }, // the image's own upright size
      placeholder: { format: "thumbhash", value },
      bytes,
    };
  },
},
```

`sourceSize` is optional but worth giving: viewers size and zoom the picture by it before the
original loads, and load the original only when it is larger than the rendition.

fdash picks the size (buckets of 128, 256, 512, 1024 and 2048 pixels), renders one file at a time
per plugin within `renditions.renderTimeoutSeconds`, caches the result by path, size, modification
time, plugin version and size, and remembers expected failures (`pluginError("invalidInput", ...)`,
`unsupported`, `notFound`; a file over the input limit counts too) so a file is not tried again until it changes. After a failure the
plugin's host process is started fresh. The harness tests a handler with `harness.render(id, bytes)`.

## Server code

The server module's default export is `definePlugin(...)` from `@fdash-app/plugin-sdk/server`:

```ts
import { actions, definePlugin } from "@fdash-app/plugin-sdk/server";

export default definePlugin({
  requires: ["commands", "tasks", "files.read", "job.progress"],
  uses: [],
  activate(activation) {}, // once per host process, before the first call
  deactivate() {}, // before the host stops; keep it short
  commands: { "word-count.count": (request, ctx) => actions.startTask("count", {}) },
  tasks: { count: async (input, t) => ({ report: undefined }) },
  vfsProviders: {}, // by contributes.vfsProviders[].id
  columns: {}, // by contributes.columns[].id: (entries, ctx) => one JSON value per entry
  operations: {}, // by contributes.operations[].id
});
```

Every handler gets a context: `ctx.call` (`{ id, caller: { userId, displayName } }`, the owner in
fdash 1.x), `ctx.signal` (`aborted`, `onAbort(listener)`: the call is no longer needed),
`ctx.log.write(level, message, fields?)` (a line in the log of the server, cut after 4,000 UTF-16 units, with your
`pluginId` and in a task the `jobId`; `fields` is any JSON, written below the key `fields`, or only its size as
`fieldsTooLarge` above 64 KiB; never file content or secrets),
`ctx.kv.get/set/delete/list(scope, ...)` with the scopes `global` (the whole instance) and `user`
(the caller; a key has 1 to 256 UTF-16 units, a value at most 64 KiB as JSON, all data of the plugin together at most 64 MiB, or `set` fails with
`invalidInput`), and `ctx.settings()`. Many parallel calls of the host count into the memory fdash
keeps for the plugin until they are answered (at most 256 MiB, then the plugin is ended), so work
through long lists in portions. Server code must not import Node I/O modules (`node:fs`,
`node:net`, `node:child_process`, ...), read environment variables or use native addons: they fail
under the permission model, and a later fdash may run plugins elsewhere. The SDK uses no Node or
DOM types.

### Errors

Expected failures are thrown as `pluginError(code, message)`; fdash shows the message. Any other exception counts as a
plugin failure. A call to fdash that fails throws an error with one of the same codes, also in the middle of a file
that is read. Nothing has to be caught: an error that goes on ends the command or the job and is shown.

| Code               | What happened                                                                                                                    | What to do                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `notFound`         | the item, root or mount is not there (any more)                                                                                  | leave the item out and go on, or list the folder again                  |
| `alreadyExists`    | something else has this name                                                                                                     | choose another name                                                     |
| `notADirectory`    | a folder was needed, this is something else                                                                                      | treat it as a file, or leave it out                                     |
| `permissionDenied` | no right to it, outside of what the plugin may use, a read-only disk or plugin store; on Windows also a file about to be deleted | do not try again; say which item it was                                 |
| `invalidInput`     | the arguments of the call are wrong                                                                                              | a mistake in the plugin, or in what the user gave it: say what is wrong |
| `unsupported`      | this fdash, disk or file cannot do that                                                                                          | do without it                                                           |
| `cancelled`        | the user cancelled, or nobody waits any more                                                                                     | stop, and let the error go on                                           |
| `timeout`          | no answer in time                                                                                                                | try once more at most                                                   |
| `noSpace`          | the disk is full or a quota is used up                                                                                           | stop: the next write fails too; say how much is needed, if you know     |
| `busy`             | another program holds the item (Windows more often than Linux)                                                                   | go on with the others and try it again at the end, then name it         |
| `changed`          | the file or archive is not what it was when it was opened                                                                        | throw away what was read; ask for its `stat` again and begin anew, once |
| `ioError`          | any other failure of a disk, a connection or a stream                                                                            | leave the item out and name it, or let the error go on                  |
| `pluginError`      | a failure of the plugin itself, or of fdash with no better code                                                                  | let it go on                                                            |

**Treat a code you do not know as `ioError`.** `errorCodeOf(error)` of the SDK does it: it answers the code of an
error, `ioError` for a code it does not know and `undefined` for an exception that is no such error. A component meets
no unknown code, because one built with another list does not load.

- A read gives at most `length` bytes and ends with the file, without an error: nothing at all when `offset` is at or past
  the end. `changed` comes when the file got shorter than it was when the read opened it, or, for the source of a mount
  or a rendition, shorter than the size the plugin was told. A file that shrank between `stat` and the read only gives fewer
  bytes, so compare their number with the size where it matters. A read without a `length` goes to the end
  the file has then, so one that grows is read with what was added. On a file system that reports more bytes than a file
  holds (Linux sysfs) it ends with `changed`: name a `length` there.
- A full disk while the bytes of an output are written ends the job with that error; the plugin's `write` does not hear of it.

## Commands and actions

A command handler gets `{ commandId, selection, cwd?, layout, pointer, formValues?, formContext? }`
(`selection` are the targets as `VfsPath`s) and returns an action within the call budget:

| Action                                 | Effect                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| `actions.none()`                       | nothing                                                                      |
| `actions.message(level, text)`         | a notice (`info`, `warning`, `error`)                                        |
| `actions.startTask(id, input, label?)` | starts the task as a job; `input` is plain JSON                              |
| `actions.submitPlan(plan)`             | shows the plan's preview; nothing runs until the user confirms               |
| `actions.openPath(path)`               | opens the path in fdash (the caller must be able to read it)                 |
| `actions.createDraft(template)`        | a job that waits on the jobs bar until Start; needs `jobs.drafts` (ADR-0027) |
| `actions.openForm(form)`               | asks the user with a form, then runs `form.submitCommand`; uses `forms`      |

`actions.openForm({ title, schema, initialValues?, submitCommand, context? })` shows a form drawn
from `schema` (a [form schema](#form-schemas)): a dialog with a mouse, a bottom sheet on a phone.
fdash checks the answer against the schema, then runs `submitCommand` (a command of the same
plugin, often the one that opened the form) where the form was opened, with the answer in
`request.formValues` and `context` in `request.formContext`. `context` stays in fdash and never
reaches the browser. A command that sees `formValues` undefined opens the form; with them it acts:

```ts
"zip.pack": (request) =>
  request.formValues === undefined
    ? actions.openForm({
        title: "Pack into zip",
        schema: { type: "object", properties: { name: { type: "string", title: "Archive name" } }, required: ["name"] },
        initialValues: { name: "photos.zip" },
        submitCommand: "zip.pack",
      })
    : actions.submitPlan(packPlan(request, String(request.formValues.name))),
```

A `VfsPath` is `{ rootId, mounts, segments }`; each segment is `{ tag: "text", val }` or, for a
name that is not UTF-8, `{ tag: "bytes", val: <base64> }`. Keep paths structured: never join
names into strings. The SDK's path types are interfaces, so convert a path to plain JSON for task
input (the template's `pathJson`).

## Columns

A column (`contributes.columns`, capability `columns`, plugin API 0.5) adds a cell to every row of the
details list. fdash asks the handler only for the rows on screen, in batches of at most 200
entries (`{ path, kind, size?, mtimeMs? }`), within the call budget, and caches the answers by
plugin version, path, size and modification time; the listing never waits for them. Answer one
value per entry in order: a number for `number` and `date` (epoch milliseconds) columns, a string
for `text` and `badge`, `null` for none. A value of another type shows as empty.

```ts
columns: {
  "word-count.size-kb": (entries) => entries.map((e) => (e.size === undefined ? null : Math.ceil(e.size / 1024))),
},
```

## Tasks

A task is long work run as a job: progress, cancel and kill work as for every job, and the task
runs in its own process. It returns `{ plan?, report? }`.

```ts
async function count(input: JsonValue, t: TaskContext) {
  for await (const entry of t.files.list(folder)) {
    /* every entry, paged */
  }
  for await (const chunk of t.files.read(path, { offset, length })) {
    /* Uint8Array chunks */
  }
  t.progress({ phase: "working", itemsDone, itemsTotal, bytesDone, bytesTotal, current });
  const answer = await t.ask({ title, message, choices: [{ id: "yes", label: "Yes" }] });
  if (t.signal.aborted) throw pluginError("cancelled", "Cancelled");
  return { report: { title: "Word count", columns: [{ id: "name", title: "Name", kind: "text" }], rows } };
}
```

`t.files.stat` of a folder says in `writable` whether fdash may change what is in it: `false` in a
root that is read-only, where every plan would fail. Ask it before long work whose plan writes there.
It is about fdash's configuration, not about the rights of the operating system, which may still
refuse a step. Files, listings and the files of an operation do not have it. The harness option
`readOnlyRoot` makes the fake root read-only.

`t.files` (`stat`, `list`, `read`) reads only what `permissions.fs: "read"` allows, read-only.
`t.progress` moves the job's bar and numbers; its text `current` is accepted but not shown yet.
A report is a table: `columns` (`id`, `title`, `kind`: `text`, `number`, `date`, `badge`) and
`rows`, one JSON object per row keyed by column id.

## Plans and plan operations

A plan is `{ title, operations, conflictPolicy }`; `conflictPolicy` is `ask`, `overwrite`, `skip`,
`rename` or `overwriteIfNewer`. Operations:

| Operation         | `val`                                             |
| ----------------- | ------------------------------------------------- |
| `mkdir`           | `{ path }`                                        |
| `copy`, `move`    | `{ from, to }`                                    |
| `rename`          | `{ path, newName }` (a segment)                   |
| `delete`          | `{ path }`                                        |
| `writeFile`       | `{ path, content }`, `content` `{ tag: "text"     | "base64", val }` |
| `editFile`        | see [Changing a file](#changing-a-file)           |
| `pluginOperation` | `{ operationId, input, inputs, declaredOutputs }` |

A command returns a plan with `actions.submitPlan(plan)`, a task as `{ plan }`. fdash validates
every operation (roots, permissions, targets), always shows the preview for a plugin's plan (each
operation can be deselected) and runs it as a job.

### Changing a file

`editFile` (plugin API 0.6.1, capability `plan.edit`, range `^0.6.1`) changes a part of an existing file, such as the tags
of a song. Your plugin still writes nothing: it says what the whole new file is, as pieces, and fdash makes it, compares it and puts it in
the place of the old one.

| Field      | Content                                                                                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | the file; no link, and no file in an archive                                                                                                                                                                     |
| `expected` | `size`, `mtimeMs`, and `parts` (`offset`, `length`, `sha256`) of what you read                                                                                                                                   |
| `pieces`   | the new file in order: `old` (a range that stays), `new` (bytes), `zeros`, `file` (a range of another file)                                                                                                      |
| `changes`  | `{ label, before?, after? }` for the preview, in words for the user; give the same thing the same `label` in every file: what most files of a folder share is said once, and a file with another value is marked |
| `keepTime` | keep the modification time; a backup that compares size and time then misses the change, so say `false`                                                                                                          |

- `old` pieces go forward and never overlap. **Every byte that you drop must lie in one of `parts`**, so nothing goes that you did not read.
- A plan carries at most 1 MiB of new bytes per file and 32 MiB in all. A larger picture comes as a `file` piece.
- When the file is not the expected one at the moment of writing, it stays and the job warns. Never repeat the plan by yourself then: read the file again.
- **Read the result before you return it.** `editedFile` gives your own parser the new file before it exists. Compare the
  tags, and that the sound begins with the same bytes.
- **Leave padding.** This version of fdash copies the whole file for each edit. A later one is to change a file of unchanged layout in place,
  without a copy. Use the padding of the format first, and grow by several KiB at once, in multiples of 4 KiB.

```ts
import { editedFile, expectedFile, fileReader, newPiece, pluginError } from "@fdash-app/plugin-sdk/server";

// `readTag` and `makeTag` are yours: they know the format. The tag stands at the start and is `tag.length` long.
const { size, mtimeMs } = await t.files.stat(path);
const file = fileReader(t.files, path, size);
const tag = await readTag(file);
const pieces = [
  newPiece(makeTag({ ...tag.fields, title: "New" }, tag.length)),
  { tag: "old", val: { offset: tag.length, length: size - tag.length } },
] as const;
if ((await readTag(editedFile(file, pieces))).fields.title !== "New")
  throw pluginError("invalidInput", "The new tag does not read back");
const expected = await expectedFile(file, mtimeMs, [{ offset: 0, length: tag.length }]);
const changes = [{ label: "Title", before: tag.fields.title, after: "New" }];
operations.push({ tag: "editFile", val: { path, expected, pieces, changes, keepTime: false } });
```

In Rust the module `edits` of the SDK has the same: `HostFile`, `EditedFile`, `new_piece`, `file_part`, `expected_file`.

## Plugin operations and the download role

An operation (`contributes.operations`) is plugin code inside a plan job: it reads its `inputs`
and writes only its declared outputs, through streams fdash opens into partial files and renames
when they end. It needs `operation.streams`.

```ts
operations: {
  async pack(input, op) {
    // op.request: { operationId, input, inputs, outputs, outputKind }
    for await (const chunk of op.files.read(op.request.inputs[0])) { /* ... */ }
    await op.outputs.mkdir(path);                          // directory outputs only
    const written = await op.outputs.write(path, chunks);  // "written" or "skipped" (conflict policy)
    op.progress({ bytesDone });
  },
},
```

When fdash skips anything the operation writes (a name that is taken or cannot be stored), a later
`delete` of its inputs in the same plan is skipped too, with a warning.

A `pluginOperation` step names the operation without the plugin id. With the **download role**
(`"download": { "label": "Zip", "extension": ".zip", "mime": "application/zip" }`, capability
`operation.download`) fdash offers the operation for downloading folders and selections: it runs
it with the selection as `inputs`, `outputKind: "download"` and one output whose path is the
file name, and streams the file to the browser (ADR-0033). An operation that writes one file
needs no change for it.

## VFS providers

A provider opens a file as a read-only folder (Enter on a matching file, or "Open as"). It reads
the file only through fdash, at any offset, also inside other archives:

```ts
vfsProviders: {
  zip: {
    async open(source, ctx) {          // source: { name, size, read(offset, length) }
      return {
        stat(path) { /* Entry */ },    // path: segments below the archive's root
        list(path) { /* Entry[] */ },
        async *read(path, range) { /* Uint8Array chunks */ },
        close() {},
      };
    },
  },
},
```

Browsing runs in the plugin host; copying out of an archive runs the same code in a job's
sandbox. A provider keeps nothing between mounts.

**Give exactly the bytes you tell.** The `size` in an entry is a promise: a read that gives fewer or more bytes, of the
whole file or of the range asked for, fails, so that a damaged archive never becomes a short copy. Leave `size` out when
you do not know it; nothing is checked then, and the file can be copied but not opened in a viewer. When the source ends
early, throw: `source.read` answers fewer bytes at the end of the archive, not an error.

## HTTP and the network allowlist

Tasks reach the network only through `t.http.fetch({ method?, url, headers?, body?, timeoutMs? })`
(capability `http.fetch`); fdash makes the request, the plugin process has no network. The
response has `status`, `headers`, `header(name)` and the body once as `body()` (chunks),
`bytes()`, `text()` or `json()`. Only `http` and `https` URLs to hosts in `permissions.network`
are allowed: an entry is a host (`api.example.org`), a host with a port (`api.example.org:8443`)
or `*.example.org` (subdomains, not `example.org` itself); without a port only the scheme's
default port. Redirects are not followed, the timeout defaults to 30 s (at most 120 s), and
request bodies are text. Other hosts fail with `permissionDenied`. Command handlers and pages get
no HTTP from fdash; a page could navigate its own frame, which fdash cannot prevent, and the
install dialog says so.

## Viewers and frame pages

A viewer is a plain HTML page (`ui/index.html` with its script) that fdash shows in an
`<iframe sandbox="allow-scripts">` with a strict Content-Security-Policy: scripts only from the
plugin's own files, no cookies, no access to fdash's page. The policy has no `'unsafe-eval'` either; the
SDK's message schemas validate without generating code in a browser, so a page needs nothing for
that, but a library that uses `eval` or `new Function` fails there. It needs `frame.v2`, and
`permissions.fs: "read"` to read files. The page talks to fdash only through
`@fdash-app/plugin-sdk/web`, bundled into the page:

```ts
import { connect } from "@fdash-app/plugin-sdk/web";

const page = await connect(window); // theme applied, fdash's keys forwarded
const file = page.file; // { path, displayName, size?, mimeType? }
const { url } = await page.fileUrl(file.path); // short-lived capability URL, supports Range (the first call answers at once)
const response = await fetch(url);
page.onContext(({ locale, settings, shown }) => apply(locale, settings, shown)); // all of it, when a part changed
const isPhone = page.device === "phone"; // anything else: treat it as a computer
page.onFocus(() => element.focus());
page.giveBackFocus();
await page.showing(otherPath); // viewer moved to another file of its folder
const shown = await page.rendition(file.path, 1920); // a smaller image of the file, or undefined
await page.call("listDirectory", { path }); // also: stat, invokeCommand, openPath, showMessage
```

`invokeCommand { commandId }` runs one of the plugin's own commands on the file the page shows,
as a menu would, and answers `null` as soon as fdash took it: the command's outcome (a message, a
plan to confirm, a job) shows in fdash, not in the page. Call it when the user presses something in the page: while
they are elsewhere it rejects with the code `CONFLICT`, and a form or a plan that comes after they left is discarded. The SDK checks every call's params before
sending (a `FrameCallError` with `VALIDATION_ERROR` otherwise), and fdash checks them again.

The user may move a viewer, or a [page in a tab](#pages-in-tabs), to a window of its own. Forms, previews of plans, questions of jobs and messages
show there. The panels do not, so `openPath`, and `invokeCommand` with a command that opens a page or a screen, reject with a
`FrameCallError` with the code `UNSUPPORTED`; fdash tells the user to attach the tab back. `page.detached` (plugin API 0.6) is
`true` in such a window: a page can hide the buttons that need these calls. The page is loaded again when it moves, and gets
what it saved with `page.saveState`. An older fdash refuses every `invokeCommand` and `startTask` there.

The channel belongs to the document that connected (frame protocol 2): fdash sends a random token
in its first message and answers only messages that carry it, which the SDK does for you. If the
page navigates its frame (a link the user follows, a reload), the new document has no token and
fdash stops answering, so a page reached from a plugin page never gets the plugin's file access.
A page built with an SDK before frame protocol 2 requires `frame.v1`, which fdash no longer
offers: rebuild it with the current SDK and require `frame.v2`.

Start the page's head with the SDK's theme script, before anything else that draws, and link the
SDK's base styles after it:

```html
<head>
  <meta charset="utf-8" />
  <script vite-ignore src="fdash-theme.js"></script>
  <link rel="stylesheet" vite-ignore href="fdash-page.css" />
  ...
</head>
```

`fdash-page.css` (`@fdash-app/plugin-sdk/page/fdash-page.css`) is the look fdash's own viewers
share, in fdash's theme with fallbacks: the page as a column, a `header` (status, note, buttons;
`.group` keeps controls together, `#notice` is the note) above a `main` that fills the rest,
scrolls and takes the focus without an outline. Add your own rules in the page; fdash's built-in
pages never restyle its selectors (`plugin-pages.test.ts`).

fdash puts its theme tokens in the fragment of the page's URL (`#--fd-fg=...`, never sent to a
server) and this script applies them before the first paint, so the page is styled from its
first frame; without it the page shows its own fallbacks until `connect` gets the theme. Ship the
file with the page: it is `@fdash-app/plugin-sdk/page/fdash-theme.js`, a classic script (not
`type="module"`, `defer` or `async`, which run too late), and the page's CSP runs scripts only
from the plugin's own files, never inline ones. With Vite, build the page with the SDK's
configuration, which copies both files next to it, and mark the tags `vite-ignore` so Vite leaves
them as they are (the template does both):

```ts
// vite.ui.config.ts
import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
import { defineConfig } from "vite";

export default defineConfig(pageViteConfig()); // pageViteConfig({ ...your options }) merges them in
```

`@fdash-app/plugin-sdk/vite` is build-time code for Node, apart from the SDK's runtime entries;
`vite` is its optional peer dependency.

A viewer opens fast because fdash asks for the opened file's content URL while the page loads and
hands it over with `init`: `page.fileUrl(page.file.path)` answers the first time without a round
trip. Later calls (the URL expired, a read failed) ask fdash for a new one.

A URL lives at most an hour and ends when the server restarts. Read through `fileAccess`, which
applies one rule on every page:

```ts
import { fileAccess } from "@fdash-app/plugin-sdk/web";

const access = fileAccess(page, file.path);
const response = await access.fetch((url) => fetch(url, { headers: { Range: "bytes=0-65535" } }));
await access.load((url) => {
  image.src = url;
  return image.decode();
}); // an element
access.forget(); // Retry: the next read asks fdash for a new URL
```

The rule: the URL held is used until 30 s before it ends (`FILE_URL_MARGIN_MS`), then fdash is
asked again. An answer of 403 or 410, or a network error once the URL has expired, asks fdash for
a new URL and reads once more, whatever that answers. Any other network error forgets the URL and
rejects, so the next read (Retry) asks fdash again. An element (`<img>`, `<video>`) cannot see the
status: any failure of `load` asks for a new URL and loads once more. `contentRangeTotal` reads
the file size from a `Content-Range` header.

The page shell of fdash's viewers is in the SDK too: `viewerChrome({ status, notice, retry })`
drives the header (`status`, `note`, `fail(text, { retry, status })`, `clear`, `onRetry`), and
`openViewer(window, { region, chrome, noFile })` connects, takes the locale, names the reading
region after the file and gives it the focus now and whenever fdash hands it over.

An image viewer shows a large picture faster from a rendition (ADR-0034): list
`frame.renditions` in `capabilities.uses` and call `page.rendition(path, edge)` with the longest
edge the picture is drawn at in device pixels (CSS pixels times `devicePixelRatio`). The answer
has, each when fdash has it, `url` (a capability URL of the rendition: immutable bytes, readable
with `fetch` or `<img>`, the file's newest content), `edge` (the size fdash chose: its nearest
size at least as large, at most 2048), `pixelSize` (the source image's own size) and
`placeholder` (`{ format: "thumbhash", value }`, a ThumbHash in base64 to draw blurred at once).
No `url` means fdash has no rendition of the file: show the original. fdash asks for the opened
file's rendition at the frame's size while the page loads and hands it over with `init`, so the
first call for it answers without a round trip when that size covers the ask. `page.rendition`
resolves `undefined` on an fdash without the capability. Load the original (`fileUrl`) only when
zoom draws more pixels than the rendition has, as the built-in image viewer does.

fdash asks the opened file's rendition with `fittedEdge(stage, devicePixelRatio, pixelSize)`: the picture
fitted to the frame, at a pixel ratio of at most 2 (`MAX_RENDITION_PIXEL_RATIO`). On a phone it asks with
`defaultFittedEdge`, which is the same but at most 1024 (`SMALL_STAGE_EDGE`) on a stage whose longer edge is at most 1000 CSS
pixels (`SMALL_STAGE_CSS_EDGE`). The SDK exports both, with `fitScale` and `isSmallStage`. When it knows the source's pixel size, the rendition in `init` is sized
by it, and it answers the page's first `rendition` call for the file whatever size that asks.

A viewer that shows only a part of a large text file asks fdash for what needs all of it (plugin API 0.6.1, capability
`frame.text`, needs `permissions.fs`; ADR-0051). `page.text(path).lines(at, { encoding })` finds the line that holds
a byte (`{ byte }`) or where a line starts (`{ line }`, the first is 1; past the end the last one):

```ts
const text = page.text(file.path);
const stop = new AbortController();
const { line, byte, lines, size } = await text.lines(
  { line: 120_000 },
  {
    encoding: "utf-8", // or "windows-1252", "utf-16le", "utf-16be": fdash does not guess
    signal: stop.signal, // ends the scan in fdash too
    onProgress: (progress) => show(progress), // "waiting" or { read, of } in bytes
  },
);
```

`matches` finds a plain text of one line, at most 1,000 characters, ignoring case unless `matchCase` is set (letter for letter as Unicode folds them, in every
language alike: `ß` finds `ẞ` but not `ss`, and the Turkish `İ` and `ı` are no `i`); `countMatches` says how often it is there, in
all and in each part of the file (1 MiB, larger in a file over 8 GiB):

```ts
const options = { encoding: "utf-8", signal: stop.signal } as const;
const next = await text.matches({ query: "error", from: 5_000, limit: 1 }, options);
const before = await text.matches({ query: "error", to: 5_000, limit: 1, back: true }, options);
next.matches[0]; // { byte, bytes }: where it begins and how many bytes of the file it has
const { matches, parts } = await text.countMatches({ query: "error" }, options);
```

Places are bytes of the file: read what stands there with a range of `fileUrl`. Matches do not overlap, and one answer has at most 10,000. A line ends with a line feed. `lines`, the number of all of them, is there once fdash has counted the whole file. The first question reads the file up
to that place, later ones take some milliseconds. fdash runs four such scans at a time, so give up what the user no longer waits for. A failure is a
`FrameCallError`; with `details.reason` `sourceChanged` the file was changed meanwhile: ask again.

A viewer that is loaded again can be where it was (plugin API 0.6): list `frame.state` in `capabilities.uses`
and call `page.saveState(state)` at every change of the user's place (its page, its zoom), with any JSON
of at most 16 KiB (`VIEW_STATE_MAX_BYTES`), nested at most 32 levels deep. Any other value throws a
`FrameCallError` (`VALIDATION_ERROR`). The SDK sends at most one state every 300 ms, the last one always,
and what waits at once when the page is hidden or goes; `null` forgets the state. For a state that takes
time to work out pass a function: it is called only for a state that is sent. `page.state` is what was
saved last, `undefined` when there is nothing. fdash loads a viewer again after a reload of the app, and
when more viewers are open than it keeps loaded in the background. The state belongs to the viewer and to
the file it shows: after `page.showing` of another file fdash has none, so save the new file's place
then. fdash keeps it on the device with the tab, does not look into it, and hands it to a later version of
your plugin as well, so check its shape. Do not save file content or secrets in it. On an fdash without
the capability `saveState` does nothing. Save a place that holds in a window of another size: the text
viewer saves the byte of the file at the top of the view, not pixels.

A page never waits forever: a call fdash has not answered within 20 s
(`FRAME_CALL_TIMEOUT_MS`) rejects with a `FrameCallError` (`IO_ERROR`), and fdash shows the
viewer with Retry when the page has not connected within 15 s (its files did not load). The page's frame is named after the file and the viewer's `title`. When a
content read fails (`fetch` rejects or answers an error; the server restarted, the connection
dropped), show the error with a Retry that asks `fileUrl` again and reads again, as the built-in
viewers do, rather than leaving "Loading…" on screen. Give your own reads a time limit
(`AbortSignal.timeout`).

The calls (`FRAME_RPC`): `listDirectory`, `stat` and `file.url` (need `permissions.fs`; in viewers only),
`invokeCommand` (the plugin's own commands), `openPath`, `showMessage`, `viewer.showing`
(capability `frame.viewer.showing`; `page.showing` resolves `false` when fdash does not offer
it), `rendition.url` (capability `frame.renditions`, needs `permissions.fs`), `text.url` (capability `frame.text`, needs `permissions.fs`; behind `page.text`) and `state.save` (capability
`frame.state`). File content never travels in messages: read it from `fileUrl`, which stays valid for
`expiresInSeconds` (at most an hour). fdash passes its theme as `--fd-*` CSS custom properties
(`--fd-fg`, `--fd-list-bg`, `--fd-font-sans`, ...) at start and on every change; give each a
fallback so the page also works alone. While the page loads fdash shows `--fd-list-bg` in its place: with
that background, which `fdash-page.css` gives it, the page does not flash as it opens. The keys fdash owns (Escape closes a viewer, F3
goes back to the list, tab switching) are forwarded by the SDK, which also follows when the user
changes them. In a viewer beside another panel they include Tab and Shift+Tab, which switch panels: give every
button and text field of a viewer a key of its own, and name it in the tooltip. With one panel, in a window
of its own and in pages in tabs, Tab moves through the page as usual. A viewer is a tab and may stay open for hours, so listen to `page.onContext` (plugin API 0.6) if
the page depends on the language or on the plugin's settings. The listener gets the whole context as it
is now, whichever part changed, so it may repeat what the page knows; `settings` is absent for a plugin
without `frame.settings` in `capabilities.uses`, and when fdash could not read them. Since plugin API 0.6.1 it also has
`device` (`phone` or `computer`) and `shown`, whether the page is on the screen and not behind another tab: a page that
asks for something again and again stops while it is not (`document.visibilityState` does not tell). `page.device` and
`page.shown` are what they were at the start. Settings saved in another window or on another device are announced too. No capability tells whether fdash calls the listener; an older
one never does. The SDK also refuses files dropped on the page, which the browser would open in place of
fdash; a page that takes them calls `preventDefault()` on `dragover` and `drop` itself. The SDK then
leaves the event alone, so the page also sets `dataTransfer.dropEffect` in `dragover`. Mark the viewer `"mobile": true` only when it works with
touch. Several viewers can open one file: the user chooses the default per type, and "Open
with…" lists the others.

## Pages in tabs

A plugin can open a page of its own in a tab (plugin API 0.6): a tool with a list, a preview, a board. Declare the
page and a command that names it, and list `frame.v2` and `frame.tab` in `capabilities.requires`:

```json
"commands": [
  { "id": "sorter.open", "title": "Sort files…", "placements": ["contextMenu"], "page": "sorter.board" }
],
"pages": [{ "id": "sorter.board", "title": "Sorter", "page": "ui/index.html", "mobile": true }]
```

fdash opens the page itself and does not ask the server code, also when a page runs the command with
`invokeCommand`. The page opens in the panel that is not active, so the list stays in view, and on a phone
as the next tab. Every run of the command opens another tab. The page needs the plugin API 0.6.0 or newer: one built
for an older one stays blank in a tab. It is built, connected and themed like a viewer's, with these differences:

```ts
const page = await connect(window);
page.slot; // "tab" ("viewer" in a viewer); page.file is undefined
page.files; // [{ path, displayName, kind }]: what the page was opened with, or undefined
page.state; // what the page saved last, or undefined
page.saveState({ session: id }); // for the tab, not for a file
```

`page.files` holds the marked files and folders, or the one under the cursor when none is marked; `kind` is the one of
listings (`file`, `directory`, `symlink` or `other`) when the command ran. fdash keeps them in memory only and never stores them, so tell these cases apart:

| `page.files`  | `page.state` | What it means                                                                     |
| ------------- | ------------ | --------------------------------------------------------------------------------- |
| a list        | `undefined`  | The page was opened with these files, or was loaded again before it saved a state |
| an empty list | `undefined`  | The page was opened and there was nothing to hand over                            |
| `undefined`   | a value      | The page saved a state. It stands for the files from then on                      |
| `undefined`   | `undefined`  | fdash was started again before the page saved a state: the files are gone         |
| `undefined`   | `undefined`  | Or the page saved a state and later took it back with `saveState(null)`           |

So save a state as soon as the page has taken its files over, with what it needs to find its work again (an
id, not a list of thousands of files: the limits of `saveState` are those of a viewer). In the last two cases say
that the files have to be chosen again. A copy of the tab gets the files the original still has but never its state,
because two pages would write to the same work; so a copy made after a state was saved has neither.

Files can be added while the page is open: list `frame.drop` in `capabilities.uses` and listen. The user drags
files or folders from a list onto the page, which gets a dashed outline, and the page is told which ones:

```ts
page.onFilesDropped((files) => add(files)); // [{ path, displayName, kind }]
```

Nothing is copied or moved. fdash adds them to `page.files` for a page that is loaded again before it saved a state;
after that the page saves them itself. The same file may be dropped twice. Files dragged in from the computer are
refused: they have no place in fdash yet, so upload them first. On a phone a page hides the list, so give it its
files with the command.

What a page in a tab cannot do:

- **Read files.** `listDirectory`, `stat`, `fileUrl` and `rendition` reject with a `FrameCallError` with the
  code `UNSUPPORTED`, whatever `permissions.fs` says. Reading belongs to a [task](#tasks) of the plugin, where it can
  be watched and cancelled: the page [starts one](#tasks-of-a-page) with the paths of its files.

Escape is the page's own: use it for the page's details and dialogs. fdash's other keys (tabs, the other panel, the
jobs) are forwarded as in a viewer. `openPath` shows the folder and leaves the page open. `invokeCommand` runs a
command of the plugin without files (an empty `selection`). Both reject with the code `CONFLICT` when they need a new
tab and the panel has as many as it may; fdash has told the user then. A page that is in the background for long may be loaded
again, as a viewer is, so nothing that matters may live only in its memory.

### Tasks of a page

A page starts the plugin's [tasks](#tasks) itself and hears how they go (plugin API 0.6). List `frame.tasks` in
`capabilities.uses`, or in `requires` when the page is of no use without them:

```ts
page.onJob((job) => show(job)); // { jobId, kind, taskId, planId, status, progress, error }
const jobId = await page.startTask(
  "sorter.scan",
  { folder: taskPath(page.files[0].path) },
  "Looking through Films",
);
await page.cancelTask(jobId);
```

- The input is any JSON of at most 4 MiB (`TASK_INPUT_MAX_BYTES`), nested at most 32 levels deep. The task gets it
  as it is, so check it there: it comes from a page. The title (at most 200 characters) names the job; without one
  it has the plugin's name.
- The paths of a page have another form than those of your server code. `taskPath(path)` of `@fdash-app/plugin-sdk/web`
  turns one into the form that `t.files` and the operations of a plan take.
- The listener hears of all jobs of your plugin, also those another page or a command started, first as they are
  when the page connects and then at every change. Compare `jobId`. `kind` is `"task"`, or `"plan"` for the job that
  carries a plan of your plugin out; both have the same `planId`. Progress comes as often as the task reports it.
- A job that ended while fdash had no connection (the computer slept) may be forgotten before the page could hear
  of it. Then it comes as `failed` with the error code `NOT_FOUND`: it may have done its work, so look at what it
  stored before you start it again.
- When the task answers a plan, its preview opens at once if the user is still in the page (its tab is active and
  nothing else in fdash has the focus) and no other preview is open; else the plan waits on the job's card. Run takes
  nothing in the first second. Closing the preview sends the page nothing, so do not wait for a job of kind `"plan"`.
- Such a job shows on the jobs bar while it runs. It leaves the list when it ended well and has no plan or report
  left to look at, and stays when it failed (ADR-0045). fdash forgets it some minutes later, so keep results in
  `ctx.kv`, not in the job.
- `startTask` rejects with a `FrameCallError`: `PERMISSION_DENIED` when the manifest does not list `frame.tasks`,
  `UNSUPPORTED` on an fdash that does not offer it, `VALIDATION_ERROR` for an input over the limits.

### Data of a page

`page.kv` (plugin API 0.6, capability `frame.kv`) is the scope `user` of `t.kv`: how a page gets what a task found, and keeps
what is too large for its state. It works in viewers as well.

```ts
await page.kv.set(`choices/${id}`, { keep: true });
const found = await page.kv.get(`found/${id}`); // undefined when there is nothing
const keys = await page.kv.list("found/"); // sorted
await page.kv.delete(`found/${id}`);
```

- Keys have at most 256 characters and values 64 KiB as JSON (`PAGE_DATA_MAX_BYTES`), nested at most 32 levels deep in a
  value from a page. All data of a plugin together have at most 64 MiB, whoever wrote them; `set` rejects with
  `VALIDATION_ERROR` beyond that, so delete what you no longer need.
- fdash does not tell the page of a change. Let a task write, and read when `onJob` says that it ended. When a page and a
  task write the same key the last one wins, so give each its own keys.
- A page never reaches the scope `global` nor secret settings. It does reach everything in the scope `user`, so do not
  keep a token there: declare a secret setting.

## Described screens

A plugin can show a screen without a web page (plugin API 0.6.1, ADR-0050; like the whole plugin API it may still change before 1.0): the server code
says what is on it, fdash draws it. So it needs no HTML, CSS or page build, looks like fdash in every theme, works on a phone, and will
work in a fdash that is no web app. Take a [page](#pages-in-tabs) for what the elements below cannot say.

```ts
import { definePlugin } from "@fdash-app/plugin-sdk/server";
import { screen, ui } from "@fdash-app/plugin-sdk/screen";

const greeting = screen(async ({ kv }) => {
  let name = await kv.get("name", "");
  return () => [
    ui.textField("Your name", name, (typed) => {
      name = typed;
    }),
    ui.button("Save", () => kv.set("name", name), { style: "primary" }),
  ];
});

export default definePlugin({
  requires: ["screens"],
  uses: ["kv.user"],
  screens: { "hello.greeting": greeting },
});
```

```json
"capabilities": { "requires": ["commands", "screens"], "uses": ["kv.user"] },
"contributes": {
  "commands": [{ "id": "hello.open", "title": "Greeting…", "placements": ["contextMenu"], "page": "hello.greeting" }],
  "screens": [{ "id": "hello.greeting", "title": "Greeting" }]
}
```

### The state and the view

The function given to `screen` runs once when a screen opens. **Its variables are the state.** It answers the view, a function that
says what the screen shows now, and which runs again after everything that happened. A handler stands at its element and just
changes the variables. There is nothing to subscribe to and nothing to update.

- The order is always label, value, handler, options.
- A handler may be `async`. Its button is busy until it ends. What it throws stands at the button or the field, so throw an
  `Error` with a sentence for the user.
- `false` and `undefined` in a list are nothing: `isWrong && ui.banner("...")`.
- The view only reads. What is expensive belongs into a variable that a handler sets.
- An element is known by its type, its label and its place. Give a `key` to what comes from a list, and to a button whose label
  changes ("Move 3 files"). Give each step of a flow its own `ui.step(name, parts)`.
- fdash hears of the answers of its own functions. After a `setTimeout` or a promise of your own call `redraw()`, or use `after(ms, run)`.

### Elements

| Element                                                   | For                                                                                                                                             |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`, `banner`, `facts`, `image`, `link`                | Something to read. A banner has a tone and may have buttons; facts are names with values                                                        |
| `button`                                                  | `style: "primary"` for the main one, `"danger"`, `confirm` for a question first, `rare` to keep it in the menu, `shortcut` for undo, redo, done |
| `textField`, `numberField`, `checkbox`, `select`          | Fields. `multiline`, `suggestions`, `mixed` for several values, `onSubmit` for Enter                                                            |
| `snippets`                                                | Texts that go into a field at its cursor, such as `{artist}` of a template                                                                      |
| `filter`                                                  | Up to seven choices that all show, each with a count                                                                                            |
| `table`                                                   | Rows and columns; measured with 100,000 rows, more may be slow                                                                                  |
| `cards`                                                   | Things to choose from with a picture and more to say; the keys 1 to 9 choose                                                                    |
| `progress`                                                | A task, with Cancel                                                                                                                             |
| `toolbar`, `footer`, `section`, `split`, `step`, `dialog` | How parts belong together                                                                                                                       |

You never say where something stands, how large it is or what happens on a small screen. fdash makes bars of buttons and grids of fields from their
order. A `split` shows details beside the list, or over it where there is no room.

**One main button.** Give `style: "primary"` to the one thing the user came for. When there are several, only that of the open dialog, else of the details,
else of the footer is drawn as the main one.

### Tables

```ts
ui.table("Contacts", contacts, {
  rowKey: (contact) => contact.id,
  columns: [
    { title: "Name", value: (contact) => contact.name, sort: true },
    {
      title: "Phone",
      value: (contact) => contact.phone,
      narrow: "below",
      onEdit: (contact, typed) => {
        contact.phone = typed;
      },
    },
  ],
  actions: (contact) => [ui.button("Call", () => call(contact))],
  empty: "Nobody yet.",
});
```

- Give all rows; fdash asks for those in view. `rowKey` is a lasting text or number, never the index. For a file use the `key` it came with.
- A handler gets the row. Compare rows by their key: after an `await` they may be other objects.
- **Edit** with `onEdit`: Enter, F2 or typing begins, Tab goes to the next cell, and what is pasted from a spreadsheet goes into several.
  `editable(row)` leaves cells out. `onEdited(rows)` runs once after each step of the user: the place to save, or to keep a step to undo.
- **Select** with `selected(row)` and `onSelect(rows, isSelected)`. Rows have boxes to tick; `selection: "rows"` selects as in a file list, and
  `menu` has the buttons for the selected rows. There a plain click selects its row alone, Ctrl and Shift take more, and a finger ticks boxes. `selected` answers `undefined` for a row that cannot be selected.
- **Widths**: `width: "wide"` for the column that matters most, `"fit"` for short ones. Every column keeps a width it can be read in. When they do not fit, texts in
  `fit` columns are cut first, then columns go: those with `narrow: "hide"`, then those with `narrow: "below"` (they stand on a second line), then the others, which stand
  below too. The last one goes first, and the first column always stays, so put what names the row there.
- **Groups**: `{ groups: [{ key, title, info, rows, collapsed, onCollapse, actions }] }` in place of the rows. A heading selects its whole group. Sorting stays
  within a group.
- **Details of a row**: put the table into `ui.split([table], current && { key: current.id, title, parts, open, onClose })` and set `current` in `onCursor`. Set `open` only in
  `onOpen`, and back to `false` in `onClose`: with little room the details cover the list, and moving the cursor should not do that.
- **`key` says which record the details are of**: the key of the row, or the keys of all rows they are of (`chosen.map(({ id }) => id)`, in any order). What
  is typed before the details of the next row are here goes into that row once they are; what comes too late for its own record never goes into
  another one, and fdash says so with the text. Set what `key` is made of at once in `onCursor` and `onSelect`, before any `await`; the log of the plugin warns otherwise.
  What is typed in the moment after a button that leads to another record by itself is told as not stored, because nobody knows whom it was meant for.
- **`key` must not contain what is edited.** A file whose name the user types keeps its path as it was read, not as it will be: with a new `key` after each letter
  the fields are those of another record, so the user is thrown out of them. The log of the plugin warns when typing changes `key`. The same goes for `rowKey`.
- Fields of a record in a dialog or in the screen itself need the same: put them into `ui.step(record.id, parts)` when the record can change under the user.
- What a table costs was measured with 100,000 rows sorted by a column: about 430 ms for the first sort, then 20 to 45 ms for a step of the user. Rows that
  come from a new array each time are compared again, so keep them in a variable.
- When the user answers a row and it no longer fits the filter, leave it there until they choose the filter again. A row that jumps away under
  the cursor makes them lose their place.

### Tasks, plans and files

A screen changes no files. It starts a [task](#tasks), which may propose a plan, and fdash asks the user.

- `await runTask(id, input, title)` starts one and waits for its end, so the button is busy; it throws when the task failed.
- `task = await startTask(id, input, title)` answers at once, for `ui.progress(task)`; wait with `await task.done`. A task has no result: let it write to `kv` and read
  that after it.
- `cancelTask(jobId)` cancels a task of your plugin. The job of a plan belongs to the user and is refused with `NOT_FOUND`.
- `onPlan((planId, state) => ...)` says what became of the preview: `shown`, `waiting`, `closed` or `started`. `onJob` hears of all jobs of the plugin.
- `files` are the marked ones, as for a page. `chooseFiles()` lets the user choose a folder, `showFile(path)` puts the cursor on a file in the other panel, and
  `onFilesDropped` hears of files dragged onto the screen. `chooseFiles`, `showFile` and `openSettings` take the user elsewhere, so they are refused with an
  error while the user is not in the screen.
- The user may move the screen to a window of its own and back. You need not do anything: the screen goes on where it was, and previews, questions and
  progress show in that window. `showFile` and `openSettings` need the main window, so there they are refused with an error, which fdash shows at the button.

### Limits

| What                                                                               | At most                    |
| ---------------------------------------------------------------------------------- | -------------------------- |
| What changes on the screen in one step, and the input of a task (as JSON in UTF-8) | 512 KiB                    |
| Changes within a second                                                            | 200 (the SDK gathers them) |
| Elements of a screen, inside each other                                            | 2,000, 12 deep             |
| Items of cards, facts, snippets, options of a `select`; choices of a `filter`      | 1,000; 7                   |
| Rows and columns of a table                                                        | 1,000,000 and 24           |
| Rows of one paste                                                                  | 2,000                      |
| Letters of a label, a title or a cell; of a field or a long text; of a key         | 1,000; 20,000; 8,000       |
| `savedState`                                                                       | 16 KiB                     |

Only the rows in view are sent, so a long table is no matter; a long list of texts is, and so is a task that gets thousands of paths. Let the task find them itself, or
put them into `kv` and give it the key. When a step shows too much, the screen stays as it was with the reason above it, a button whose task got too much says so,
and the log of the plugin has the size and the limit.

### Dialogs

`ui.dialog` stands in front of the screen. fdash writes the name of the plugin below it and closes it itself as soon as the user wants that; take it out of
the view in `onClose`, or it comes back with the next button they press. One that appears without a press of the user does not get the focus on its main
button.

### What survives

The variables are gone when the tab closes, and when the process of the plugin ends (an update, a restart, a crash). fdash opens the screen
again then. `const saved = savedState({ step: "source", address: "" })` is an object that comes back as it was: change its properties. It holds at most
16 KiB; put more into `kv`. Keep the `jobId` of work that must not run twice there and go on with `followTask(jobId)`. Its status is `unknown` when fdash
has forgotten it: look at what it did before you offer it again.

### Pictures

`{ from: "asset", path: "logo.svg", dark: "logo-dark.svg" }` is a file in the folder `assets/` of the package, `{ from: "kv", key }` one that a task stored
with `kv` as a `data:` URL (`data:image/...`, at most 64 KiB). fdash loads those in view and never recolours them. Say with `pictures: "portrait"`
which room they get, or the rows move while pictures come.

### Testing a screen

`openScreen` opens it without fdash. Things are found by what the user reads, and an error says what is there instead.

```ts
import { createPluginHarness, openScreen } from "@fdash-app/plugin-sdk/testing";

const test = await openScreen(greeting, { kv: { name: "Ada" } });
await test.type("Your name", "Grace");
await test.press("Save");
expect(test.kv.get("name")).toBe("Grace");
```

- `rows()`, `element(type, label)` and `texts` say what shows; `open`, `edit`, `select`, `cursor`, `collapse` and `dismiss` do what the user does.
- With `harness: createPluginHarness(plugin, ...)` the tasks the screen starts really run in it, and both have the same `kv`.
- `onCall` answers what the screen asks of fdash, such as `chooseFiles`; what it throws the screen gets as an error.
- `openScreen(greeting, { state: test.state })` is the screen after a restart. No test waits for a clock: `pass(ms)`.

### Looking at a screen

Write down which screens to show with which data; a sample is what `openScreen` takes, so a test can use it too:

```ts
import type { ScreenPreviews } from "@fdash-app/plugin-sdk/testing";
import { greeting } from "./greeting.ts";

export const previews = {
  Greeting: { screen: greeting, samples: { empty: {}, "a name": { kv: { name: "Ada" } } } },
} satisfies ScreenPreviews;
```

`pnpm preview:screens <that file>` in a checkout of the fdash repository shows them in the browser, drawn by the web app's own components, with a
choice of the sample, the theme and the size. It draws again after each save. Tasks run in the `harness` of a sample, or are answered by its
`onCall`. Pictures from `assets/` are not shown yet. There is no preview without the checkout yet.

Larger examples are in `packages/plugin-sdk/src/screen/samples/` of the fdash repository.

## WebAssembly plugins

Server code may be a WebAssembly component instead of JavaScript (OQ-6, ADR-0037), written in Rust
or any language that builds components. fdash runs it in the same plugin host and job sandboxes,
with the same handshake, capabilities, calls, limits and crash handling as a JavaScript plugin;
the rest of fdash cannot tell them apart. Pages stay HTML and JavaScript. fdash's own plugins with server code are
such components (`plugins/`); the example in JavaScript is `templates/plugin`.

**The interface** is the WIT package `fdash:plugin@0.6.1` in `packages/contracts/wit` of the fdash
repository, the same definition the SDK's TypeScript types are generated from. A component imports
any of the host interfaces of the world `base` (`log`, `kv`, `settings`, `source`, `files`,
`outputs`, `job`, `http`, `bytes`), exports `lifecycle` and the guest interfaces it contributes:

```wit
package acme:word-count;

world plugin {
  include fdash:plugin/base@0.6.1;
  export fdash:plugin/commands@0.6.1;
  export fdash:plugin/tasks@0.6.1;
}
```

**Building with Rust** (`wit-bindgen` 0.64.1, the target `wasm32-unknown-unknown`, `wasm-tools`):

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown
wasm-tools component new target/wasm32-unknown-unknown/release/word_count.wasm -o dist/plugin.wasm
```

with `crate-type = ["cdylib"]` and `wit_bindgen::generate!({ inline: "<the world above>", path:
"<fdash>/packages/contracts/wit", generate_all })`. A complete example is
`tooling/wasm-test-plugin` in the fdash repository (a command and task plugin with file streams,
progress, questions and kv). In the manifest:

```json
"entry": { "server": "dist/plugin.wasm", "runtime": "wasm" }
```

The template's `npm run package` packs it like any file under `dist/`.

fdash's own plugins in Rust are written with the crate `packages/fdash-plugin-sdk` (Apache-2.0), which hides the bindings
and has helpers for streams, files and errors; its README has an example, and `plugins/checksum` is a whole plugin. The crate
is not published yet and may still change. Its bindings read the WIT beside it (`packages/contracts/wit`), so a copy of
its folder alone does not build, and as a member of the workspace `plugins/Cargo.toml` it takes versions from there. Until it is published,
write against the WIT with `wit-bindgen` as above.

**What a component sees:**

- WIT types as the bindings of its language. `json` values are JSON text (parse and serialise them
  yourself), 64-bit integers are integers (fdash refuses values above 2^53 on the wire), paths are
  the flat `vfs-path` with `path-segment` names, never OS paths.
- Functions are asynchronous (`async func` in the WIT, `async fn` and `.await` in Rust): the ones you
  export, and every host call with a result. Work that goes on after the answer, such as the bytes of
  `vfs.read`, is a task of its own (`wit_bindgen::spawn_local`, feature `async-spawn`). Bytes come
  through `bytes.read` and `bytes.write` on stream ids, as for JavaScript.
- Expected failures are the `err` case of a result: return `plugin-error { code, message, details }`
  and fdash shows the message; a failed host call returns its `plugin-error`.
- No WASI: build for `wasm32-unknown-unknown`. A component importing anything outside
  `fdash:plugin` (clocks, files, random, environment) is refused at load, as is one built against
  another package version.

**Limits and differences:**

- Calls overlap wherever they wait, as in a JavaScript plugin: between reading a stored value and
  writing it back another call may run. Code that does not wait runs alone, and holds up the others.
- A trap (a Rust panic, `unreachable`, out-of-bounds memory) ends the plugin process: fdash counts
  it as a crash, restarts the host after a backoff and disables the plugin after repeated crashes,
  and a task fails with reason `crashed`. Return errors instead of panicking.
- Cancellation arrives as `cancelled` errors of host calls: of those that wait, or else of the next one. Later
  calls are served again, so that you can clean up. A long computation without host calls
  is ended by the call timeout or the job's cancel, which kills the process.
- All calls of a WebAssembly plugin that wait may together carry at most 64 MB, and at most 10,000 may wait. The
  values of one call or one answer may take 256 MB as fdash counts them, about four times their text: enough for a plan
  of 50,000 moves between folders six deep. More ends the process as a crash. The core counts the values of a
  message too, in its own way and for a plugin in JavaScript as well, and ends a plugin whose message has over 256 MiB of
  them: the call fails and says to select fewer items. The same plan between folders eight deep, 58 MB of JSON, is too large for it. It may have 1,024 outgoing streams open.
  Write a large result in pieces of about 256 KiB and wait for each: with pieces of 1 MB, 64 writes that wait at one
  time already use up the 64 MB.
- fdash compiles a component once after each start of the server, in the background (ADR-0042).
- The SDK's test harness (`@fdash-app/plugin-sdk/testing`) runs JavaScript plugins only; test a
  component's logic with your language's tests and the component through a local fdash.
- Panic messages are not shown (`panic = "abort"` on `wasm32-unknown-unknown`); log with
  `log.write` before returning an error.

## Testing with the harness

`@fdash-app/plugin-sdk/testing` runs your server module in memory with the harness playing fdash, so
contract tests need no fdash, processes or disk:

```ts
import { createPluginHarness } from "@fdash-app/plugin-sdk/testing";
import manifest from "../manifest.json" with { type: "json" };
import plugin from "./server.ts";

const h = createPluginHarness(plugin, {
  manifest, // validated as fdash does, its `api` range against the SDK; ids and permissions enforced
  files: { "notes/a.txt": "one two", "notes/empty/": "" },
  settings: { apiKey: "test" },
  http: (request) => ({ status: 200, body: '{"title":"Alien"}' }),
  answer: (question) => ({ choice: "yes" }),
  chunkSize: 4, // streams arrive in chunks of at most 4 bytes
});

await h.hello("task"); // the handshake; rejects on a missing capability
await h.command("word-count.count", { selection: [h.path("notes/a.txt")] });
await h.task("count", input);
const mount = await h.mount("zip", zipBytes, "a.zip"); // then mount.list(""), mount.read("a.txt")
await h.operation("pack", { inputs: [h.path("notes")], outputs: [h.path("out.zip")] });
h.messages; // every call both ways, in order (stream calls left out)
h.progress;
h.logs;
h.kv;
h.written;
h.writtenText("out.zip");
h.folders;
h.cancel(); // aborts the calls in progress, as a cancelled job
```

Paths are in the fake root `test` (`h.path("notes/a.txt")`). Given the manifest, the harness
invokes only declared commands, refuses file access without `permissions.fs: "read"` and HTTP to
hosts outside `permissions.network`; without `http` or `answer` handlers those calls fail with
`unsupported`. Its key-value store has fdash's limits: a key of 1 to 256 UTF-16 units, a value of at
most 64 KiB of JSON. The harness offers every capability the SDK knows unless `capabilities` says
otherwise; fdash offers all but `columns` today. `textBytes` and `bytesText` convert UTF-8. The
template's `src/server.test.ts` is a complete example.

## Building, packaging and installing

Plugins are built with Vite (ADR-0035), like fdash's built-in plugins:

- `vite.config.ts`: a library build of `src/server.ts` into `dist/server.js`, one ES module with
  the SDK bundled in, target ES2024.
- `vite.ui.config.ts`: the SDK's `pageViteConfig()`, an app build with `root: "ui"`, `base: "./"`
  into `dist/ui/`, with `modulePreload: false` (the page may load scripts from its own files only)
  and the SDK's page files copied next to the page.

`npm run build` runs both. `npm run package` (`scripts/package-plugin.mjs`)
checks the manifest as the harness does and that every file it names exists, and writes `<id>-<version>.fdplug` with
`manifest.json`, `dist/`, `icons/`, `assets/`, `README.md` and `LICENSE`; sources and tests stay
out. Install it on the plugins page as described [above](#from-zero-to-an-installed-plugin).
Install refuses a package whose manifest is invalid, whose `api` range fdash does not implement,
whose component was built for another version of the plugin API,
which needs a capability fdash does not offer, whose id is a built-in plugin's, or whose version
is installed already.

## Versioning and compatibility

- **Your plugin** follows semver in the manifest's `version`; install and upgrade need a new
  version. The manifest is the only place for it (fdash reads it at install and start, and the
  package's name carries it); the template's `package.json` has none, and fdash's built-in plugins
  are checked to have none (`plugin-pages.test.ts`).
- **The plugin API** is what fdash guarantees to plugins: the server interface (`fdash:plugin`), the messages of
  pages, the manifest's meaning. It has one version (`PLUGIN_API_VERSION`, 0.6.1) and is experimental
  (`PLUGIN_API_STABILITY`) until 1.0. The version of fdash says nothing about plugins: a change they can notice
  always raises the version of the API.
- **`api` in the manifest** is the range of API versions your plugin works with. fdash refuses a plugin whose range
  contains none of the versions it implements (`PLUGIN_API_VERSIONS`: 0.6.1), at install and at start. The range
  starts at the API version your SDK names: `^0.6.1`, or `^0.6.2` with an SDK made for 0.6.2. The harness and the
  package script refuse another start and a pre-release, which the API never has. A plugin with pages only is protected by its range alone, as it has no server
  code that could report a version.
- **An SDK** only helps to develop against one version of the API, which it names (`PLUGIN_API_VERSION` in
  `@fdash-app/plugin-sdk/server` and in the crate `fdash-plugin-sdk`). Its own version counts its own changes and
  may differ. The plugin reports the API version of its SDK when it starts, and fdash runs it when it has that
  version or a newer one of the same line (same major; for `0.x`, same minor).
- **A WebAssembly component** carries the API version it was built for in the names of its imports and exports. fdash
  reads them at install and refuses a component of another line or of a newer version, whatever the range says.
  Within a line it keeps running without a new build. Build it again for each new line: fdash runs components of its
  newest line only.

- **Capabilities** are for what an fdash may lack or switch off although its API has it: list one in `uses`
  and check before using; a plugin that `requires` it is not started where it is missing, with a
  clear reason, instead of failing on a call.
- **The manifest format** is `manifestVersion` 1; unknown fields need the `x-` prefix.
- `@fdash-app/plugin-sdk` brings the `@fdash-app/contracts` it was made with as its dependency; import only the SDK.

### When the version of the API rises

| Change                                                                             | Before 1.0 | From 1.0 |
| ---------------------------------------------------------------------------------- | ---------- | -------- |
| Breaking: something is removed, renamed, needs more, or fdash sends a new value    | minor      | major    |
| Addition: a new function, interface, message, capability, optional field or option | patch      | minor    |
| Fix that a plugin can notice                                                       | patch      | patch    |
| Anything a plugin cannot notice, a new version of fdash or of an SDK               | none       | none     |

An addition raises only the patch before 1.0, because a new minor version is another line: every plugin with
`^0.6.0` would be refused and every component would have to be built again for something it does not use. A plugin
that needs the addition says so in its range (`^0.6.1`), and an fdash without it refuses the plugin at install.
fdash may send a page a message of a new type at any time; that is an addition. The page part of the SDK drops what it does not
know. A page without the SDK must do the same: look at `type` and ignore every message it has no use for.
For the types of the WIT it counts who sends them. What only your plugin sends (`plan`, `operation`, `task-result`) may
get optional fields and new cases, and what only fdash sends (`task-request`, `http-response`) may get optional fields. Your
component does not know them and runs on. What goes both ways gains no value or case within a line. The list
`error-code` does not change at all: a component built with another list does not load.

## Not available yet

Declared in the manifest and validated, but not used by this fdash: named
reports. Plugins may declare them now; their manifests keep loading when fdash adds them.
