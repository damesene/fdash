# M4 plan: mobile layout and clipboard

Status: in progress.

## Acceptance criteria (brief section 16)

- [x] The mobile Playwright suite passes on the emulated Android profile (touch: paging, phantom
      pages, direction lock, edge exclusion, long-press selection, action bar, drag to tab, tab and
      path bar menus, pull to refresh): `e2e/mobile-*.spec.ts`.
- [x] Resizing a desktop window across the breakpoint keeps all tabs and selection:
      `e2e/desktop-resize.spec.ts`.
- [x] Owner requirement (added during M4): the app never scrolls or overflows as a whole, on desktop
      or phone, in either layout: `e2e/page-overflow.spec.ts` (docs/testing.md).
- [x] Owner requirement (added during M4, item 11): multi-select and its actions on a phone are
      reliable: `e2e/mobile-multiselect.spec.ts` passes `--repeat-each=10` on the Android profile
      without a failure (icon-tap selection of folders and files, copy and paste, cut and paste,
      Copy to and Move to, delete, rename, a 5000-entry folder, opening during selection, drag to a
      tab with copy and move; results checked on disk).

## Work items

| #   | Item                                                                                                                                                                                                                                                                                                                                                          | Status  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | CI: suites per need, parallel jobs, sharded end-to-end tests, Docker job checks the build id; app shell grid fix (done before the plan, see decisions-log 2026-12-20)                                                                                                                                                                                         | done    |
| 2   | Core: clipboard drafts (create, add, paste, clear; copy drafts paste repeatedly, a cut draft is consumed by its first paste), routes and live events; saved tab sets and bookmarks as per-user records with revisions (ADR-0019), routes and live events                                                                                                      | done    |
| 3   | `web-core`: layout and input policy with hysteresis and overrides (`web-core/layout`), gesture constants and classifiers (`web-core/gestures`), single-layout tab strip, phantom pages, selection mode, `TargetResolver` ("ask" in single), action bar model, clipboard model                                                                                 | done    |
| 4   | Web, both layouts: clipboard bar and commands (Ctrl+C, Ctrl+X, Ctrl+V, new or add), Copy to and Move to with the folder picker, drag to tab and to the other panel with the action dialog (dnd-kit), saved tab sets, per-device layout and input settings                                                                                                     | done    |
| 5   | Web, single layout: scroll-snap tab paging rendering the active tab and its neighbours, phantom "New tab" and "Bookmarks" pages, direction lock, edge exclusion, long-press selection and ranges, bottom action bar, tab and path bar menus, pull to refresh, compact rows, 44 px targets, haptics                                                            | done    |
| 6   | PWA: manifest, service worker (app shell network first, cache only offline, never blocks a new version), `share_target` uploading into a chosen folder                                                                                                                                                                                                        | done    |
| 7   | Tests: unit tests for every model in item 3; mobile Playwright suite on the Android profile; resize across the breakpoint keeps tabs and selection                                                                                                                                                                                                            | done    |
| 8   | Carried over: R-B1 (a job waiting for the startup cleanup shows `running`), R-B4 (test of three failed upload attempts under one key)                                                                                                                                                                                                                         | done    |
| 9   | Review per `review-checklist.md`, fixes, tag `m4-done`, push, refresh the preview                                                                                                                                                                                                                                                                             | planned |
| 10  | Styling per brief: Tailwind and Radix primitives in ui-kit, styles in components, tokens as CSS variables: `theme.css` tokens and density, primitives with tests, architecture tests; apps/web and every ui-kit component migrated, `styles.css` deleted, preflight on, the primitives lint rule on                                                           | done    |
| 11  | Phone UI after MiXplorer (owner): icon-tap selection (brief 11.7 item 5), compact density by default and comfortable as a device setting, two-line rows with type icons and folder item counts, icon action bar with a selection mode and Properties, home icon and ⋮ in the breadcrumb row, spinner pull to refresh, multi-select e2e specs                  | done    |
| 12  | Unix-like path text form (owner decision 2026-12-20): `/`, `/media`, `/media/Deep`, `/media/a.zip//acme-zip.zip:/dir`; domain, contracts, path bar (home icon in both layouts, `/` on the roots overview), SQLite migration of step paths, docs and tests                                                                                                     | done    |
| 13  | Maintainability: one layout selection point (`LAYOUTS`, a complete composition per layout with its own header and bar, header and function-key items from web-core), file-size limit (ESLint `max-lines` 300), dedupe; enforced by architecture tests and lint                                                                                                | done    |
| 14  | TC-style rows, semantic surface tokens, header icon (owner, 2026-12-20): no active-panel frame; selection as text colour; outline cursor (accent in the active panel, dashed muted in the other); accent-tinted active path row; shaded areas from semantic tokens over a primitive palette, contrast and palette-use tests; app icon in both headers         | done    |
| 15  | URL routing and browser back (owner decision 2026-12-20, brief 11.12): the address `/?path=...` names the active tab's folder (a query parameter, owner decision 2026-12-20); reload and shared links open it; Back and Forward walk one timeline of folder changes across tabs (tab history mirrors it); system back ends selection and closes dialogs first | done    |

## Decisions taken for M4

- New tab from the phantom page starts in a copy of the current folder (setting: or the home root).
- Bookmarks are a per-user list of folders with revisions, added and removed from the tab menu and
  shown on the "Bookmarks" phantom page with the roots and the saved tab sets.
- Layout and input overrides and the new-tab start are device settings (browser storage through a
  port), not user settings, as brief 11.3 says "stored per device".
- Item 6 ships the share flow as `useShareTarget({ source, upload, askFolder })`; until the folder
  picker of item 4 exists, `askFolder` is a temporary prompt for the active tab's folder
  (`ui/share-target-prompt.tsx`). Item 4 passes the picker as `askFolder` and removes the prompt
  (done: the shell passes `useFolderPicker().pick`, the prompt is gone).
