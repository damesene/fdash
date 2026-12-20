# Testing UI

Goal: end-to-end and component tests survive refactoring of components and even a change of the UI
framework, as long as the UI stays a web UI. Owner decision of 2026-12-19 (brief 15.2 and 15.3).

## Selector rules

1. Find elements in this order:
   1. by accessibility role and accessible name (`getByRole`, `getByLabel`);
   2. by `data-testid`, only where an element has no meaningful role or name (a panel, a file row,
      the tab strip, the "+ New tab" page).
2. Forbidden: CSS classes, DOM structure (nesting, child order, `nth`), XPath, internal component
   names, and visible text that is not the element's accessible name (`getByText`, `getByTitle`,
   `getByPlaceholder`, `getByAltText`, `hasText` filters, `querySelector`, walking the DOM with
   `children` or `parentElement`). ESLint enforces this (`eslint.config.mjs`:
   `eslint-plugin-playwright` rules plus `no-restricted-syntax`).
3. `data-testid` values are part of the UI contract: kebab-case names by meaning, not appearance
   (`file-panel-left`, not `blue-box`). Every value is listed below. Changing or removing one requires
   updating this file in the same commit; `tooling/architecture/src/testids.test.ts` fails when code
   and this list disagree. Values are string literals, never built at runtime (lint-enforced), so
   the check sees all of them.
4. Tests run with the UI language fixed to English, so accessible names do not depend on
   translations. v1 ships English only; if more locales are added, tests for them check only that
   translations exist, not behaviour.
5. End-to-end specs talk only to page objects (`e2e/pages/`): every selector and interaction lives
   there, specs never call `getBy*` or `locator` (lint-enforced). When the UI changes, only page
   objects change. Component tests (Testing Library) query by role, label or documented
   `data-testid` directly; the component is their page.
6. When a test cannot find an element by role, that is most likely an accessibility bug: fix the
   accessibility (role, label, name), do not add a `data-testid` by reflex.

## Test suites

Vitest tests are split by what they need, defined once in `tooling/architecture/src/test-suites.ts`
and run as Vitest projects (`pnpm test:<suite>`). CI runs each suite in its own parallel job.

| Suite     | What it covers                                                           | Needs             |
| --------- | ------------------------------------------------------------------------ | ----------------- |
| `unit`    | domain, application, contracts, web-core, plugin-sdk, architecture rules | nothing           |
| `web`     | apps/web and ui-kit in a simulated DOM                                   | happy-dom         |
| `node`    | adapters-node, job-runtime, server, worker and plugins in one process    | temp dirs, SQLite |
| `process` | files named `*.process.test.ts`: real worker and plugin host processes   | `tsc -b` first    |
| `perf`    | files named `*.perf.test.ts`, serially (see "Timing tests")              | `tsc -b` first    |

`test-suites.test.ts` fails when a test file belongs to no suite or to two, when a test that starts
a process is not named `*.process.test.ts`, or when a unit test of a pure package imports I/O. A
new package adds its folder to the right suite. End-to-end tests are independent of each other, so
CI shards them per test (`--shard`); locally they run with one worker because they share a server.

## Timing tests

Tests that assert a time limit (for example the 10,000-entry listing under 500 ms) are named
`*.perf.test.ts`. `pnpm test` runs them after all other tests, one file at a time
(`vitest.perf.config.ts`), so they measure fdash and not the load of parallel test files. Never
loosen a limit to make such a test pass.

## Page objects

| Page object                          | File                           | Covers                                                                                                             |
| ------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `FdashApp`                           | `e2e/pages/fdash-app.ts`       | Opening the app, keys, notices, function keys, downloads, upload, failed core requests, the others                 |
| `LiveEvents`                         | `e2e/pages/fdash-app.ts`       | The live event WebSocket routed through a test: hold events, drop and restore the connection                       |
| `HeldRequests`                       | `e2e/pages/fdash-app.ts`       | Core requests held without an answer (a stuck proxy or mount) until released                                       |
| `FilePanel`                          | `e2e/pages/file-panel.ts`      | One panel: tabs, path bar (also typing a path), file list (rows, cursor, selection, sort), status, listing error   |
| `SettingsDialog`                     | `e2e/pages/settings-dialog.ts` | The personal settings dialog                                                                                       |
| `JobsDrawer`                         | `e2e/pages/jobs-drawer.ts`     | The jobs drawer: its toggle (count, `aria-controls`), jobs by label, their state and actions                       |
| `FileActionDialog`, `ConflictDialog` | `e2e/pages/file-dialogs.ts`    | Dialogs of copy, move (target, policy), new folder, rename and delete (waiting, cancel); a job's conflict question |
| `UploadConflictDialog`               | `e2e/pages/file-dialogs.ts`    | The question about uploaded files whose names exist                                                                |
| `Pwa`                                | `e2e/pages/pwa.ts`             | The manifest, the service worker, a newer build served, offline, files shared by another app and their prompt      |

The roots overview is a `FilePanel` showing roots. The cursor is exposed only through the
listbox's `aria-activedescendant`, so `FilePanel.cursor()` follows that reference; row names in
order are read from the options' `aria-label` (their accessible name). Both stay inside the page
object.

Planned with their features: `JobsDrawer` (M3), `ClipboardBar` (M4), `ActionDialog` (M4),
`PluginSettings` (M5).

## `data-testid` registry

Status `in use` means the value exists in the code; `planned` values are reserved names for upcoming
features and may change until they are in use.

| data-testid        | Element                            | Why no role or name is enough                                       | Status                                        |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------- | --------------------------------------------- |
| `file-panel-left`  | Left file panel                    | Two panels share the same role and structure                        | dropped (M2): a region named "Left panel"     |
| `file-panel-right` | Right file panel                   | Same as above                                                       | dropped (M2): a region named "Right panel"    |
| `tab-strip`        | Tab strip of a panel               | A tablist exists per panel; identifies the panel's strip            | dropped (M2): a tablist named "<panel> tabs"  |
| `file-row`         | One entry in a file list           | Rows have a role, but tests need the row container of a named entry | dropped (M2): an option named after the entry |
| `jobs-drawer`      | Jobs drawer                        | A region whose title changes with its state                         | planned (M3)                                  |
| `new-tab-page`     | "+ New tab" phantom page on mobile | Not interactive, no accessible name                                 | planned (M4)                                  |

No `data-testid` is in use yet.
