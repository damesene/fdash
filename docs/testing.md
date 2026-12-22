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
| startup   | `pnpm measure:startup`: cold starts of the built server (see below)      | `tsc -b` first    |
| image     | `tooling/docker/check-image.sh <image>`: the built Docker image          | Docker, an image  |

The `unit`, `web` and `node` suites run without per-file isolation (`isolate: false`): the files
of one Vitest worker share modules and the simulated DOM, which saves most of the import and DOM
setup time. A test file must therefore leave nothing behind: mocks, stubbed globals and environment
variables are restored by the config, and `tooling/architecture/src/shared-environment-guard.ts`
restores timers and storage and fails a file that leaves rendered elements in the document (call
`cleanup` from Testing Library after each test). The `process` suite keeps isolation.

`test-suites.test.ts` fails when a test file (under `apps`, `packages`, `plugins`, `templates` or
`tooling`) belongs to no suite or to two, when a perf file is outside the perf run's globs
(`PERF_INCLUDE`), when a test that starts a long-lived process (a worker, a plugin host) is not named
`*.process.test.ts`, when a test runs a short command that ends within the call (`execFileSync`,
`spawnSync`) outside the node and process suites, or when a unit test of a pure package imports I/O. A
new package adds its folder to the right suite. End-to-end tests are independent of each other, so
CI shards them per test (`--shard`); locally they run with one worker because they share a server.

## Timing tests

Tests that assert a time limit (for example the 10,000-entry listing under 500 ms) are named
`*.perf.test.ts`. `pnpm test` runs them after all other tests, one file at a time
(`vitest.perf.config.ts`), so they measure fdash and not the load of parallel test files. Never
loosen a limit to make such a test pass. Large read-only fixtures (the 10,000 empty files) are built
once under `.test-tmp/fixtures/` by `persistentEmptyFiles` and reused by later runs, so repeated
runs do not write thousands of files each time; delete the folder to rebuild them.

## Startup measurement

Brief 14 item 9 asks for startup to be measured from M6 onwards so regressions are visible.
`pnpm measure:startup` (`tooling/startup/measure-startup.mjs`, CI job "Startup time") starts the
built server 5 times, each with a fresh configuration folder as on a first start, and takes the
median of:

| Measure                                               | Budget  | Measured (2026-12-21, 3-core dev machine) |
| ----------------------------------------------------- | ------- | ----------------------------------------- |
| Spawn to `GET /api/v1/health` answering 200           | 2000 ms | 530 ms                                    |
| Spawn to the first complete listing of 10,000 entries | 2500 ms | 750 ms                                    |
| SIGTERM to exit (exit code 0 required)                | 1000 ms | 13 ms                                     |

The medians and every run go to the job summary; a median over its budget fails the job. The
budgets are about 3.5 times the measured medians (a run with cold caches right after a Docker
build took 1760 and 2510 ms), because CI runners differ and share their machine; they still catch a
start that scans, activates plugins or migrates every time. Never raise a budget to make a run
pass without finding the cause. The 10,000 empty files are built once under
`.test-tmp/startup/` and reused. The web's time to the first rendered listing is not measured yet
(m6-plan item 8).

`tooling/docker/check-image.sh <image>` (CI job "Docker image") checks the built image: its size
against a budget (320 MB, measured 284 MB), a healthy start with a read-only root filesystem,
no-new-privileges and PUID/PGID (the owner of a file the server uploads and of a folder a job
worker creates; a zip opened by the built-in archive plugin in its host process), a healthy start with `--user` and no capabilities, the refusal of `PUID=0`, and a
clean `docker stop` (exit code 0 within 5 s). `deploy/verify.sh` checks the README's deployment
example end to end (README "Verifying the example"); it needs network access for the Caddy and
Authelia images and is run by hand, not in CI.

## Page objects

| Page object                                              | File                                 | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FdashApp`                                               | `e2e/pages/fdash-app.ts`             | Opening and reloading the app, keys, notices, function keys, downloads, upload, history back, the others                                                                                                                                                                                                                                                                                                                                                                          |
| `AppHeader`                                              | `e2e/pages/app-header.ts`            | The header (owner decision 2026-12-21): the logo and its app menu ("fdash": Upload, Settings; a popup under the logo or a sheet), one row with the tab strips, both panels' tab offsets, the title bar tokens' fallbacks and the window drag regions by computed style (ADR-0028); `FdashApp.upload` and `openSettings` go through it                                                                                                                                             |
| `BrowserHistory`                                         | `e2e/pages/browser-history.ts`       | The address, Back and Forward, loading an address directly (a shared link, also one whose folder shows an error) and reloading                                                                                                                                                                                                                                                                                                                                                    |
| `CoreTraffic`                                            | `e2e/pages/core-traffic.ts`          | Traffic with the core routed through a test: failed or counted requests, a newer server build                                                                                                                                                                                                                                                                                                                                                                                     |
| `LiveEvents`                                             | `e2e/pages/core-traffic.ts`          | The live event WebSocket routed through a test: hold events, drop and restore the connection                                                                                                                                                                                                                                                                                                                                                                                      |
| `HeldRequests`                                           | `e2e/pages/core-traffic.ts`          | Core requests held without an answer (a stuck proxy or mount) until released                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PageFit`                                                | `e2e/pages/page-fit.ts`              | The rule that the page never scrolls (see below), with a self-test that breaks the shell                                                                                                                                                                                                                                                                                                                                                                                          |
| `InsecureContext`                                        | `e2e/pages/insecure-context.ts`      | Plain HTTP without `crypto.randomUUID` (removed before the app loads), with a check that it is gone                                                                                                                                                                                                                                                                                                                                                                               |
| `AnyLayout`                                              | `e2e/pages/any-layout.ts`            | The same action in whichever layout is shown (mouse in the dual layout, touch in the single one), the active tab's listing error                                                                                                                                                                                                                                                                                                                                                  |
| `FilePanel`                                              | `e2e/pages/file-panel.ts`            | One panel: tabs (`tabStrip`, in the header), path bar (also typing a path), file list (rows, cursor (`cursorTo`: by keyboard), selection, sort), status, listing error                                                                                                                                                                                                                                                                                                            |
| `FilterBar`                                              | `e2e/pages/filter-bar.ts`            | Type to filter (the feature module `filter`): the input at a panel's foot, typing in the list, editing and closing it, unfiltered listings held back so the core filters                                                                                                                                                                                                                                                                                                          |
| `SettingsDialog`                                         | `e2e/pages/settings-dialog.ts`       | The personal settings dialog                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `JobsDrawer`                                             | `e2e/pages/jobs-drawer.ts`           | Jobs list: the status line's jobs button as its toggle (`aria-controls`), nothing pending, the panel rising from the jobs row or status lines and covering none (pin), the current job a chip opened, cards (corner, dismiss), the phone's panel above the status line across the screen, its height, the heading row staying put while the rows scroll, closing with the button, Alt+J, Escape, no sideways scroll, jobs by label, their state and actions                       |
| `expectRanToday`                                         | `e2e/pages/job-times-rows.ts`        | Job times (the feature module `job-times`): a jobs list row says when its job ran after its state                                                                                                                                                                                                                                                                                                                                                                                 |
| `clearFinishedButton`, `expectClearFinishedOnHeadingRow` | `e2e/pages/clear-finished-button.ts` | "Clear finished" (the feature module `clear-finished`): the button on the jobs list's heading row, at the row's end before the desktop's pin                                                                                                                                                                                                                                                                                                                                      |
| `RETRY`, `retryOnChip`, `retryOnRow`                     | `e2e/pages/retry-jobs.ts`            | Retry (the feature module `retry`): the glyph at the start of a failed job's chip and row                                                                                                                                                                                                                                                                                                                                                                                         |
| `JobsBar`                                                | `e2e/pages/jobs-bar.ts`              | The jobs row: chips by label in order (newest first), a chip's Start, Answer, a module's job action, Cancel, Discard, Remove and details, its progress, the status line's jobs button and its counts (inside the status line, a press just outside misses it), the row across both panels on a desktop, no sideways scroll, the glyph targets (`elementFromPoint` at and 15 px inside the tile's edges, and just outside it; rows share them)                                     |
| `StatusMessages`                                         | `e2e/pages/status-messages.ts`       | The app's message (live region "Messages"; none in the header): an error opens the jobs, its X dismisses it, an info goes; on a desktop the band over both status lines (from the left panel's edge to All jobs, its X at its end, covering both counts or leaving them uncovered by a hit test)                                                                                                                                                                                  |
| `expectMousePressShows`, `expectTouchPressShows`         | `e2e/pages/press-feedback.ts`        | The press veil of buttons and menu items (`data-pressed`, an inset shadow) shows while a mouse button or a finger holds a control and goes after the release                                                                                                                                                                                                                                                                                                                      |
| `BookmarkHotlist`                                        | `e2e/pages/bookmarks-hotlist.ts`     | Bookmarks module: the bookmark button of a path row (filled state) and its hotlist: items, choosing, a popup at the button or a sheet on a phone (`panelHotlist`, `singleHotlist`)                                                                                                                                                                                                                                                                                                |
| `ShortcutsDialog`                                        | `e2e/pages/shortcuts-dialog.ts`      | The keyboard shortcuts page: rows by command title, their chords, recording a key, conflict and refusal messages, remove, reset, reset all, search                                                                                                                                                                                                                                                                                                                                |
| `ActionBarSettings`                                      | `e2e/pages/action-bar-settings.ts`   | The "Action bar" settings page: the two lists' rows by command title, the marker line between this screen's icons and More, Move down to the end, dragging a grip with a finger or the mouse, Reset to defaults, Save                                                                                                                                                                                                                                                             |
| `FileActionDialog`, `ConflictDialog`                     | `e2e/pages/file-dialogs.ts`          | Dialogs of copy, move (target, policy), new folder, rename and delete (waiting, cancel); a job's conflict question                                                                                                                                                                                                                                                                                                                                                                |
| `UploadConflictDialog`                                   | `e2e/pages/file-dialogs.ts`          | The question about uploaded files whose names exist                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Pwa`                                                    | `e2e/pages/pwa.ts`                   | The manifest, the service worker, a newer build served, offline, shared files (their folder picker's title)                                                                                                                                                                                                                                                                                                                                                                       |
| `ClipboardDrafts`                                        | `e2e/pages/clipboard-drafts.ts`      | Clipboard drafts waiting with the jobs ("Not started"): cards or jobs list rows by what they hold, Start (an icon button), X (Discard), the "waiting to paste" count; the "New clipboard" or "Add to existing" question                                                                                                                                                                                                                                                           |
| `FolderPicker`                                           | `e2e/pages/folder-picker.ts`         | The folder picker: start groups (open tabs, roots, then modules' groups: bookmarks, one per tab set), folders, up, choose, cancel                                                                                                                                                                                                                                                                                                                                                 |
| `CommandMenus`                                           | `e2e/pages/menus.ts`                 | Menus (`menu`, `menuitem`): file ("File actions"), tab, path, the app menu ("fdash"), "More actions", "Sort", "Selection"; where a menu opened (at a point, below an element), shortcut hints; entries in order with separators (`---`); category submenus (owner decision 2026-12-21: a `menuitem` with `aria-haspopup="menu"` opening a `menu` named by the category, by hover, Right Arrow or a tap; a flyout beside its parent; the phone sheet's "Back from <category>" row) |
| `ListMouse`                                              | `e2e/pages/mouse.ts`                 | The mouse in lists and tab strips: right click, right drag across rows, right hold until a menu shows, middle click; counting browser context menus nobody kept away                                                                                                                                                                                                                                                                                                              |
| `PanelSplitter`                                          | `e2e/pages/panel-splitter.ts`        | The splitter between the dual layout's panels ("Panel width" `separator`): drag, ratio tip, double click, keys, panel widths                                                                                                                                                                                                                                                                                                                                                      |
| `PlacesList`                                             | `e2e/pages/menus.ts`                 | The places view: roots and what modules add (bookmarks, saved tab sets), as a dialog (`FdashApp.openPlaces`, Alt+B) or the first page of the single layout; entries of a group, opening one                                                                                                                                                                                                                                                                                       |
| `BookmarkRows`                                           | `e2e/pages/bookmarks-places.ts`      | Bookmarks module: the bookmarks section of the places view: the handle of each row (`handle`, `drag` by mouse or finger, `moveWithKeys`, `cancelMove`, `announcement`) and Remove (`manageBookmarks` opens it from the hotlist)                                                                                                                                                                                                                                                   |
| `TabSetDialog`, `clearTabSets`                           | `e2e/pages/tab-sets-dialog.ts`       | Tab sets module: the dialog naming a new tab set; `clearTabSets` empties the `tab-sets` collection for a spec                                                                                                                                                                                                                                                                                                                                                                     |
| `SingleLayout`                                           | `e2e/pages/single-layout.ts`         | The single layout: one tab strip (in the header), shown list (or its listing error), phantom pages, action bar, drop targets, row gestures by real touch                                                                                                                                                                                                                                                                                                                          |
| `SinglePager`                                            | `e2e/pages/single-pager.ts`          | The single layout's pages (`SingleLayout` extends it): paging swipes, the left edge swipe to "Bookmarks" and touches in its zone, direction lock, pull to refresh                                                                                                                                                                                                                                                                                                                 |
| `FileRows`                                               | `e2e/pages/file-rows.ts`             | Rows of a file list and its selection, shared by `FilePanel` and `SinglePager`; `rows` are the entries, `allRows` adds the parent row, `parentRow` (`PARENT_ROW`, "Parent folder")                                                                                                                                                                                                                                                                                                |
| `SingleLayoutChecks`                                     | `e2e/pages/single-layout-checks.ts`  | Geometry on a phone: touch target hit areas, 44 px rows, order of the parts, one-row header, path alignment                                                                                                                                                                                                                                                                                                                                                                       |
| `Touch`                                                  | `e2e/pages/touch.ts`                 | Real touch input over CDP `Input.dispatchTouchEvent`: tap, hold, long-press, swipe, touch drag                                                                                                                                                                                                                                                                                                                                                                                    |
| `MouseDrag`                                              | `e2e/pages/mouse-drag.ts`            | A mouse drag in progress (`FilePanel.startDrag`): over a target, Shift down or up, Escape, drop; the drag image by its name ("Copy 2 items", "Move 1 item", "Cannot drop here"). `FileRows.expectDropTargetRow` checks the framed row, `FilePanel.dropFiles` drops files from the computer (drag events with a `DataTransfer`), `FilePanel.dropFromDisk` drops real files and folders from the disk over CDP `Input.dispatchDragEvent`, so folders arrive as folder entries       |
| `PluginDialogs`                                          | `e2e/pages/plugin-dialogs.ts`        | A plugin's plan preview ("Plan: <title>": operations, Run, Cancel) and a plugin task's report ("Report: <title>": table, Copy, Close); the test plugin `e2e-demo` is written by `make-e2e-root.mjs`                                                                                                                                                                                                                                                                               |

Every folder listing starts with the parent row `..` (named "Parent folder"). `FileRows.rows`
and `rowNames()` leave it out, so counts and "the first row" mean the folder's entries; a spec
that needs it uses `parentRow` or `allRows`. Home puts the cursor on the parent row, so a spec
that wants the first entry by keyboard uses `FdashApp.cursorToFirstEntry()`.

The roots overview is a `FilePanel` showing roots. The cursor is exposed only through the
listbox's `aria-activedescendant`, so `FilePanel.cursor()` follows that reference; row names in
order are read from the options' `aria-label` (their accessible name). Both stay inside the page
object.

### Row states

How a row looks is read from computed styles of the row an accessible reference names, never from
classes (`FileRows`): the cursor row is the listbox's `aria-activedescendant`, and
`expectCursorDrawn("active" | "inactive" | "none")` reads its `outline-style` (solid in the active
panel, dashed in the other one, none on touch) and expects the cursor fill in the active panel
only. `expectSelectionColour(selected, unselected)` expects a selected row in another text colour
than an unselected one, at normal weight and with no fill of its own (under the active cursor it
has the cursor's fill). `expectNoListFrame()` expects no ring or outline on the
list itself (the active panel shows in its cursor and its accent-tinted path row only). Colours are
compared between rows, not with literal values, so the specs hold in both themes.

A finger's drag and its drop menu ("Copy or move 1 item", with "Copy here" and "Move here") are
`TouchDrag`'s (`e2e/pages/touch-drag.ts`): `toRow`, `toTab` and `viaTab` (rests on a tab until it
springs open, `SPRING_LOAD_MS` from `web-core/gestures`) drive `Touch.dragThrough`, which runs a
check while the finger rests on the last target (the drop frame through
`expectDropTargetRow`, the drag image by its name). Mouse drags (`FilePanel.dragRowTo`, `ListMouse.rightDragAcross`, `PanelSplitter.dragBy`)
move the pointer in steps like a hand does, so the drag sensors start as for a user. Menus are
named by their items' accessible names (`aria-label`), so shortcut hints never count as text. The
browser's own context menu cannot be seen by the page: `ListMouse.watchNativeMenus()` counts
`contextmenu` events that reach the window without `defaultPrevented`, and
`expectNoNativeMenu()` expects none (`desktop-mouse.spec.ts`). Playwright's Chromium sends
`contextmenu` on the press as Linux does; `ListMouse.browserMenuEventAt(point)` sends it at the
element hit there as Windows does on the release (`rightClickAsWindows`, `holdRightAsWindows`,
`desktop-native-menu.spec.ts`). Touch helpers take their thresholds (long-press time, direction lock,
the left edge zone, edge exclusion, pull distance, 44 px targets) from `web-core/gestures`, so tests and app agree;
`mobile-thresholds.spec.ts` touches just inside and just outside each of them. A swipe rests the
finger before lifting it, so Chrome starts no fling (a tap during a fling only stops it, no click,
as on a phone), then waits until the page had no scroll or pointer events for 150 ms.

Touch targets are checked by their hit area, not their box (`SingleLayoutChecks.expectTouchTargets`):
`elementFromPoint` 21 px above, below, left and right of a control's centre must hit the control,
while the control looks at most 36 px tall; file rows are exactly 44 px. The check waits for at
least one target, so a renamed role cannot make it pass empty.

Every spec imports `test` and `expect` from `e2e/fixtures/test.ts`. Its automatic `cleanState`
fixture runs before every test: it removes jobs and clipboard drafts, gives the work root its known
contents and sets the stored settings to the defaults. A module's per-user data is cleared by the
module's own specs in a `beforeEach` (`clearBookmarks`, `clearTabSets` in its page objects), so the
fixture survives removing the module. Specs keep no
resets or restores of their own; a `beforeEach` only adds data a file needs (many files, long
names). Device settings live in the browser context, which is new for every test.

Specs named `desktop-*.spec.ts` run only on `desktop-chromium`, `mobile-*.spec.ts` only on
`android-chromium` (Pixel 7 with real touch); the others run on both.

Planned with their features: `PluginSettings` (M5).

## The page never scrolls

The app never scrolls or overflows as a whole, on desktop or phone, in either layout (owner
requirement, M4): `html`, `body`, `#root` and the shell are exactly the viewport (`100dvh` with a
`100vh` fallback) with `overflow: hidden` and `overscroll-behavior: none`; only inner areas scroll
(the file list vertically, tab strips horizontally, dialogs and the jobs panel internally). Grid and
flex children that hold a scroller have `min-width: 0` and `min-height: 0`, and long names, paths,
tab titles and notices are cut with an ellipsis or wrap inside their box. Dialogs fit the viewport
down to 320 px. `html`, `body`, `#root` and the shell clip their content, so their sizes alone prove
nothing: `FdashApp.expectNoPageOverflow()` (`PageFit`) asks `main` and every ancestor of it to scroll
as far as it can and expects none to move or to have more content than room, expects the window at
0, 0 (also after a wheel), every open dialog and menu inside the viewport, and the header, the tab
strips, `main` and the bottom toolbar ("Function keys" or "Actions") fully inside it. A resize waits
until the layout followed it. A self-test in `page-overflow.spec.ts` puts a 3000 px block into the
shell (and scrolls it) and expects the check to fail;
`e2e/page-overflow.spec.ts` runs it on both projects at widths 320, 412, 860, 940 and 1400 in the
roots overview, a folder with a 200-character name and a deep path, with the reload notice, the jobs
drawer, a selection (the action bar in selection mode), a clipboard draft with the jobs, each dialog, the menus
(tab, path, More actions, Sort, Selection), the drop menu and a conflict question
open.

## `data-testid` registry

Status `in use` means the value exists in the code; `planned` values are reserved names for upcoming
features and may change until they are in use.

| data-testid          | Element                                                         | Why no role or name is enough                                                                              | Status                                               |
| -------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `file-panel-left`    | Left file panel                                                 | Two panels share the same role and structure                                                               | dropped (M2): a region named "Left panel"            |
| `file-panel-right`   | Right file panel                                                | Same as above                                                                                              | dropped (M2): a region named "Right panel"           |
| `tab-strip`          | Tab strip of a panel                                            | A tablist exists per panel; identifies the panel's strip                                                   | dropped (M2): a tablist named "<panel> tabs"         |
| `file-row`           | One entry in a file list                                        | Rows have a role, but tests need the row container of a named entry                                        | dropped (M2): an option named after the entry        |
| `jobs-drawer`        | Jobs drawer                                                     | A region whose title changes with its state                                                                | dropped (M4): the jobs corner, by role and name      |
| `new-tab-page`       | "+ New tab" phantom page on mobile                              | Not interactive, no accessible name                                                                        | in use                                               |
| `row-icon`           | Type icon of a row (tap target)                                 | Part of a listbox option; a control inside an option is not allowed                                        | in use                                               |
| `pull-spinner`       | Pull-to-refresh spinner                                         | Decorative (`aria-hidden`); its state is announced by a status                                             | in use                                               |
| `file-type-icon`     | File type icon of a row                                         | Decorative (`aria-hidden`); the option is named after the entry                                            | in use                                               |
| `viewer-page`        | The iframe of a viewer's plugin page                            | An iframe has no role; its title names it, but title locators are not allowed                              | in use                                               |
| `menu-item-icon`     | Icon before a menu item's label                                 | Decorative (`aria-hidden`); the menu item is named by its label                                            | in use                                               |
| `leading-icon`       | Command icon before a text label                                | Decorative (`aria-hidden`); the button is named by its text                                                | in use                                               |
| `plugin-badge`       | Puzzle badge on a plugin command's icon                         | Decorative (`aria-hidden`); the command is named by its title (ADR-0026)                                   | in use                                               |
| `plugin-icon`        | A plugin command's own SVG icon (a mask)                        | Decorative (`aria-hidden`); drawn as a CSS mask, it has no role (ADR-0026)                                 | in use                                               |
| `reorder-grip`       | Drag grip of a `ReorderList` row                                | Decorative (`aria-hidden`); Move up and Move down are its accessible way                                   | in use                                               |
| `ui-root`            | The UI root (`UiRoot`)                                          | A plain container with no role; it carries the theme and input tokens                                      | in use                                               |
| `drop-target-row`    | Marker inside the row a drop would go into                      | The frame is a style only; drag states have no ARIA role (`aria-dropeffect` is deprecated)                 | in use                                               | in use |
| `drag-icon`          | Icon of the drag image                                          | Decorative (`aria-hidden`); the drag image is named by what a drop does                                    | in use                                               | in use |
| `count-badge`        | A count on a button (the jobs button)                           | Decorative (`aria-hidden`); the button's name says what the counts mean                                    | in use                                               |
| `hold-indicator`     | Ring at the pointer while a button is held                      | Decorative (`aria-hidden`); what the hold does is the menu that opens                                      | in use                                               |
| `tab-strip-scroller` | Scroll area of a tab strip (tabs and New tab)                   | A plain scrolling container with no role; tests check it is no window drag region in the header (ADR-0028) | dropped (2026-12-21): the tablist is the scroll area |
| `tab-icon`           | An icon a tab draws: the roots tab's drive, a locked tab's lock | Decorative (`aria-hidden`) inside a tab, whose children are presentational; the tab is named by its title  | in use                                               |

`new-tab-page`, `row-icon`, `pull-spinner`, `file-type-icon`, `menu-item-icon`, `leading-icon`, `plugin-badge`, `plugin-icon`, `reorder-grip`, `ui-root`, `drop-target-row`, `drag-icon`, `count-badge`, `hold-indicator`, `tab-icon` are the `data-testid` values in use (`ui-root` only to read the theme the page applies). The row icon toggles the row's
selection when tapped (owner decision 2026-12-20); keyboard and screen reader users select through
the listbox (Space, Shift+arrows) and the selection commands, so the icon needs no role of its own.
