# ADR-0031: Features are modules

- **Status:** Accepted (owner decision 2026-12-21)
- **Date:** 2026-12-21

## Context

Optional behaviour (bookmarks, tab sets, gestures, job tile buttons, menu categories) had grown into
the shell: props and branches for one feature in the layouts, special cases in menus, context fields
of one feature in the shared command context, special routes and repositories on the server. A
change to one of them touched many files, and none could be switched off or removed in one place.
Type to filter was built as the first module (decisions-log 2026-12-21) to prove the pattern; the
owner decided to make it the rule for every optional feature, new and existing.

## Decision

Every optional feature that is not a core property of the app is one module:

- **One folder per side:** `packages/web-core/src/modules/<name>/` (pure state, commands, default
  keys, action bar and menu entries), `apps/web/src/modules/<name>/` (its runtime state, UI and
  strings) and, when it stores per-user data, `packages/contracts/src/modules/<name>/` (its
  `defineUserData` declaration). Nothing else holds feature code; a server part, if any, stays small
  (a use case option and one function) or uses a generic core service such as the per-user data
  store (ADR-0032).
- **Reached only through its `index.ts`** (dependency-cruiser `module-entry-only`); modules reach
  each other only through their entries (`modules-isolated`).
- **One registration line per side:** `modules/registry.ts` of web-core (with its `enabled` flag),
  of apps/web and, for stored data, of contracts. Switched off, a module contributes nothing: no
  commands, keys, action bar or menu entries, UI, strings or reaction to typing.
- **Removable** by deleting its folders, its registry lines and its e2e specs
  (`e2e/*-<name>.spec.ts`) and page objects (`e2e/pages/<name>-*.ts`);
  `pnpm check:module-removal <name>` proves the rest still type-checks, keeps the dependency rules
  and passes the unit and web suites. Tests outside the module never name its commands or ids.
- **Generic extension points only.** The shell and the layouts offer slots any module may fill and
  never props, context fields or branches for one feature: commands (with a generic target item),
  typed text, a listing narrowing, a panel footer, the end of a path row, sections of the places
  view, overlays (menus and dialogs a module opens), entries of the fixed menus and the action bar,
  default keys and strings. A new kind of slot is added to the shell when a module needs it, in the
  same change, with no knowledge of that module.

**Core or feature.** A part is core when the app is not a working file manager without it, or when
other parts depend on it; core is extended in the core, with an ADR when it changes a contract.
Everything else is optional behaviour on core APIs that nothing depends on: a feature, built as a
module.

Approved split (owner 2026-12-21):

- **Core:** the workspace model, listing, navigation, file operations and jobs (including the jobs
  bar and list), clipboard, upload and download, keyboard and commands, status messages, settings,
  plugins, the layouts (compositions), ui-kit including press feedback.
- **Features:** type to filter (done first), bookmarks with the hotlist, tab sets, menu categories,
  the edge swipe to the places page, pull to refresh, the share target, Retry, Clear finished, job
  times, the right-button setting, list thumbnails (added 2026-12-23, see below).

Amended (owner 2026-12-22, OQ-8): the right-button setting stays core. It is a branch of the core
pointer policy and a field of the device settings; a module would need per-device module settings,
a settings-dialog slot and a pointer-policy contribution for one choice. The share target becomes a
module with the manifest's `share_target` generated at build time from its registry flag (OQ-9).

Amended (2026-12-23, renditions follow-up a; C-127 decided): list thumbnails (ADR-0034) are the
module `thumbnails`. The shell gained two generic extension points for it, with no knowledge of
the module: a row decorator of the file lists (a component rendered with a list's rows that
reports what to draw in place of rows' icons, ui-kit `FileListRow.leading`) and settings of this
device declared by a module (`CoreModule.deviceSettings`, on/off choices the settings dialog
lists, stored per module under `DeviceSettings.modules`). The content probe stays core: the
listing, opening a file and Info depend on it.

Amended (2026-12-26, ADR-0053): settings of a module are no longer kept per device. They are settings of the user
(`CoreModule.settings`, declared in contracts, with a category and a section), which may have another value on a phone.

Amended (2026-12-25, ADR-0047): installing from plugin repositories is the module `plugin-repositories`; the plugins page
with uploaded packages stays core. The shell gained three generic extension points on that page: a tab, a heading above the
installed plugins and a part of each installed plugin's entry.

## Alternatives considered

- **Feature flags inside the shell** (conditions around existing code): switching off is possible,
  removing is not, and every feature still spreads over the shell. Rejected.
- **Runtime plugins for every feature:** plugins run sandboxed and talk through the SDK; built-in UI
  behaviour such as the hotlist would need SDK surface for the whole shell. Too heavy for features
  that ship with the app; modules are compile-time and typed.

## Consequences

- The shell grows generic slots instead of feature props; a feature that needs a new slot adds it
  without naming itself.
- Migrating the listed features is work spread over several changes, one feature per commit, each
  proven by `pnpm check:module-removal <name>`.
- Stored per-user data of features goes through one generic store (ADR-0032), so removing a feature
  leaves its file untouched and only reported.
