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

## Page objects

| Page object     | File                          | Covers                                                       |
| --------------- | ----------------------------- | ------------------------------------------------------------ |
| `FdashApp`      | `e2e/pages/fdash-app.ts`      | Opening the app, the shell, access to the other page objects |
| `RootsOverview` | `e2e/pages/roots-overview.ts` | The list of configured roots                                 |

Planned with their features: `FilePanel` (M2), `TabStrip` (M2), `JobsDrawer` (M3), `ClipboardBar`
(M4), `ActionDialog` (M4), `PluginSettings` (M5).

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
