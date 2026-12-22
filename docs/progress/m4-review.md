# M4 review: mobile layout and clipboard

Independent review of `git diff m3-done..0fbfcbf` (144 commits, 566 files) against `docs/brief.md`
(sections 11 and 15), `AGENTS.md`, `docs/progress/m4-plan.md` (acceptance criteria, items 1 to 23)
and `docs/progress/review-checklist.md`. The diff was read package by package (web-core, ui-kit,
apps/web, contracts, domain, application, adapters-node, apps/server, e2e, tooling, docs). Date:
2026-12-20.

**Verdict of the first pass: not clean** (0 blocker, 1 major, 15 minor, 15 nit). **Fix pass
(2026-12-20):** every finding is fixed or recorded; each says where below. Every finding
was checked against the code at `0fbfcbf`; findings that could not be confirmed are left out.

What was run: `pnpm check` once, exit code 0 (190 test files, 1580 tests, plus the perf suite with
4 files and 9 tests). The `MODULE_NOT_FOUND` and heap out-of-memory stacks in the log come from
isolation tests that expect them. Biome reports 5 warnings (comma operator in
`apps/web/src/features/files/file-actions.test.ts`, unchanged since M3). The e2e suite was not run
(CI ran it green on the parent commit). Process tests were not repeated 10 times in this pass
(checklist item 13): M4 changed no process code apart from R-B1's `waiting` flag.

## Findings

### Major

**M4-1 (major): a second finger during a swipe leaves the phone pager stuck between pages.**

- Where: `apps/web/src/features/gestures/use-touch-gestures.ts:75-79` (`start`, branch
  `event.touches.length !== 1` calls `reset()`); `apps/web/src/ui/layouts/single/pager.tsx:88-117`.
- What is wrong: when a second finger lands while a swipe is running, `reset()` clears `swiping`
  and `state` without calling `onSwipeEnd` or `onEnd`. When the fingers lift, `end()` returns early
  because `state === null`. In `Pager`, `swipeBase.current` stays non-null and `scrollSnapType`
  stays `"none"`, so the page stays half scrolled; the layout effect at line 108 and the
  `scrollend` handler at line 117 skip while `swipeBase !== null`, so tapping a tab in the strip
  no longer moves the pager either. It recovers only with the next swipe.
- Why it matters: a pinch or an accidental second touch is common on a phone; the main navigation
  of the single layout then looks broken.
- Fix: call `cancel()` (which sends `onSwipeEnd(0, 0)` and `onEnd("ignored")`) instead of
  `reset()` in the multi-touch branch; add a hook test with a two-touch `touchstart` during a swipe.
- Fixed in `855dcfa`: a second finger calls the same path as `cancel()` while a swipe runs; hook tests in `use-touch-gestures.test.tsx` and the e2e "a second finger during a swipe puts the page back, and tabs still turn it" in `e2e/mobile-gestures.spec.ts` fail without the fix.

### Minor

**M4-2 (minor): the page turn takes its direction from the drag, not from the flick.**

- Where: `packages/web-core/src/gestures/page-turn.ts:23-24`.
- What is wrong: `turn` is true on velocity alone, but `step` uses the sign of `dx`. A short drag
  left (`dx = -30`) ending in a fast flick right (`velocity = +0.5`) turns to the next page.
- Why it matters: the page moves against the finger's last motion.
- Fix: when the turn comes from velocity, take the direction from `velocity` (or require both to
  have the same sign); add a unit test.
- Fixed in `b09d480`: a flick against the drag snaps back; unit test in `page-turn.test.ts`.

**M4-3 (minor): stored shortcut overrides for commands that no longer exist are kept and can take
a chord.**

- Where: `packages/web-core/src/keymap/keymap.ts:70-92`, `packages/web-core/src/keymap/shortcut-editor.ts:33-45`.
- What is wrong: `buildKeymap` and `startShortcutEditor` keep every id of the stored `keymap`,
  including ids removed in M4 (`file.copyTo`, `file.moveTo`, item 20). `commandFor` returns the
  alphabetically first id for a shared chord, so a dead id can win over a live command and the key
  does nothing; the shortcuts page reports a conflict with a command it does not list.
- Why it matters: removing a command (as item 20 did) silently breaks a user's key.
- Fix: drop override ids that are not in the command registry when building the keymap and the
  editor and when saving (keep plugin ids by checking against the registry, not only the defaults);
  test with a stale id.
- Fixed in `d4dff6b`: `knownOverrides` drops ids the registry does not know when building the keymap, in the editor and on save; tests in `keymap.test.ts` and `shortcuts-dialog.test.tsx`.

**M4-4 (minor): tabs past 50 per panel are lost on reload; a large tab set fails to save.**

- Where: `packages/web-core/src/workspace/workspace-layout.ts:79,90`; `packages/web-core/src/user-data/tab-sets.ts:14-17`.
- What is wrong: nothing caps the number of tabs (the phone's "New tab" phantom page included),
  but `encodeWorkspaceLayout` keeps the first `MAX_TABS_PER_PANEL` (50) and, if the active tab was
  beyond them, restores tab 0. `tabSetOf` does not cap, so saving more than 50 tabs fails the
  contract's `max(50)` with a validation error.
- Why it matters: silent data loss on reload (item 19) and an unexplained save error.
- Fix: enforce the limit when opening tabs (command disabled at the limit), or keep the active tab
  when truncating and cap `tabSetOf` with a notice.
- Fixed in `32f4f6c`: the limit is enforced when opening tabs (`canOpenTab`; New tab and Duplicate tab disabled, no phone "New tab" page at the limit), so encoding keeps every tab; logged in the decisions log. Tests in `workspace-layout.test.ts`, `tab-commands.test.ts`, `single-layout.test.ts`.

**M4-5 (minor): the stored user settings reuse the wire schema for `actionBar`.**

- Where: `packages/adapters-node/src/storage/json-user-settings-repository.ts:8,32`.
- What is wrong: `StoredSettingsSchema` uses `ActionBarOrderSchema` from `@fdash-app/contracts`
  (with the wire limits of 200 items and 200-character ids), although the comment at lines 15-18
  says the stored shape belongs to the adapter "so either can change without the other".
- Why it matters: tightening the contract would make existing `settings.json` files unreadable
  without a `schemaVersion` bump or migration (principle 6, ADR-0018).
- Fix: a local stored schema (two arrays of strings) as for the other stored fields.
- Fixed in `4f89e0c`: a local `StoredActionBarSchema` (two string arrays); the v1 migration test still decodes, and a new test reads lists beyond the wire limits.

**M4-6 (minor): the folder address is absolute from `/`, contrary to the stated reason for the
query parameter.**

- Where: `packages/web-core/src/navigation/folder-address.ts:3-6,19-21`; `packages/web-core/src/navigation/navigation-controller.ts:133`.
- What is wrong: the comment and brief 11.12 say the app may be served below a path prefix, but
  `addressOf` returns `/` and `/?path=...`, which `pushState` resolves against the origin root.
  Under `/fdash/` the first folder change leaves the app's path, and the
  `addressOf(shown) === address` check never matches. (The Vite build has no `base` yet, so
  prefixes do not work anywhere today.)
- Fix: relative addresses (`?path=...`, the page's own pathname for the roots overview), or drop
  the prefix claim from the comment and the brief.
- Fixed in `6c8f006` (docs): the prefix claim was dropped from brief 11.12 and the `folder-address.ts` comment; addresses stay absolute (decisions log). Docs only, no test.

**M4-7 (minor): the "selected rows, else the cursor row" rule is written three times.**

- Where: `packages/web-core/src/commands/file-commands.ts:70-81` (`actionItems`),
  `packages/web-core/src/listing/selection-info.ts` (`selectionInfo`),
  `packages/web-core/src/targets/drag-drop.ts:106-116` (`dragPayload`); also `writableHere` in
  `clipboard/clipboard-commands.ts:110` and `commands/file-commands.ts:85`, and the query parsing
  twice in `navigation/folder-address.ts:30,40`.
- Why it matters: the copies already differ (`sameName` against `nameKey`, `menuScope` handled
  differently); checklist item 15 (one concept, one place).
- Fix: one helper in `listing/` used by all three; one `writableHere`.
- Fixed in `348cb23`: `listing/target-rows.ts` (`targetRows`, `markedRows`) used by file commands, Properties, drag and the clipboard; one `writableActiveFolder`; one query parser in `folder-address.ts`. A refactor: the new helpers have their own tests (`target-rows.test.ts`, `writable-location.test.ts`), the existing behaviour tests pass unchanged.

**M4-8 (minor): the pager writes a non-custom inline style.**

- Where: `apps/web/src/ui/layouts/single/pager.tsx:54,94` (`element.style.scrollSnapType`).
- What is wrong: AGENTS.md "Styling": inline styles set only custom properties.
  `styling.test.ts` checks JSX `style` props only, so this passes the check.
- Fix: toggle a data attribute (`data-gliding`) with a `data-[gliding]:snap-none` class; consider
  extending the styling check to `.style.` assignments in apps/web.
- Fixed in `2450727`: `data-gliding` with `data-gliding:snap-none`; the styling check now also flags `.style.x =`, `style["x"] =` and `setProperty` of non-custom properties in `.ts` and `.tsx` (new case in `styling.test.ts`).

**M4-9 (minor): stale input allow-list entry.**

- Where: `tooling/architecture/src/layout-selection.ts:41`.
- What is wrong: `apps/web/src/ui/settings-dialog.tsx` is in `INPUT_ALLOW_LIST`, but the file
  compares with no input type (its options are `auto`, `touch`, `mouse`). The entry exempts a whole
  file for nothing. (Its `LAYOUT_ALLOW_LIST` entry at line 23 is still needed.)
- Fix: remove the entry; ideally the test fails on allow-list entries that match nothing.
- Fixed in `17af650`: the entry is removed and `layout-selection.test.ts` fails on an allow-list entry whose file no longer breaks the rule without it.

**M4-10 (minor): opening "Action bar" or "Keyboard shortcuts" from Settings drops unsaved changes.**

- Where: `apps/web/src/features/shell/use-shell-dialog-actions.ts:82-93`; `apps/web/src/ui/settings-dialog.tsx:97-98`.
- What is wrong: both buttons close Settings, whose edits live in local state, without asking;
  Cancel on the page does not return to Settings.
- Fix: save or ask first, disable the buttons while the form is dirty, or open the page on top and
  return to Settings.
- Fixed in `f6fb15b`: Settings keeps its edits as a `SettingsDraft` while the sub-page is open and comes back with them on close or save; tests in `use-shell-dialog-actions.test.tsx` and `settings-dialog.test.tsx`, e2e in `desktop-shortcuts.spec.ts`.

**M4-11 (minor): the jobs corner reads the wall clock.**

- Where: `apps/web/src/features/jobs/use-job-corner.ts:37,42,50` (`Date.now()`).
- What is wrong: AGENTS.md: time is always injected. The card auto-hide (item 17) cannot be tested
  deterministically.
- Fix: take the time from `Platform` (or a clock parameter).
- Fixed in `5fffcd1`: `Platform.now` is injected; `use-job-corner.test.tsx` drives the hide time with a fake clock.

**M4-12 (minor): a drag in `ReorderList` never scrolls its container.**

- Where: `packages/ui-kit/src/reorder-list.tsx:84-105`.
- What is wrong: the grip is `touch-none` and there is no autoscroll. In the Action bar page (a
  scrolling `Dialog`) the two lists are taller than a phone screen, so a row cannot be dragged to a
  place off screen; only Move up and Move down get there (item 22: "drag by a grip with ...
  finger").
- Fix: scroll the nearest scrolling ancestor while the pointer is near its edge.
- Fixed in `8dca3ed`: a drag near the edge of the nearest scrolling ancestor scrolls it (`edge-scroll.ts`, requestAnimationFrame); tests in `reorder-list.test.tsx`.

**M4-13 (minor): an e2e page object finds the theme root by a DOM attribute selector.**

- Where: `e2e/pages/fdash-app.ts:301,315` (`document.querySelector("[data-input]")`).
- What is wrong: AGENTS.md "Testing": never CSS selectors or DOM structure; elements by role and
  accessible name, `data-testid` only where neither exists. Added in M4.
- Fix: read the theme from an element found by role (e.g. `getByRole("application")` or `main`'s
  closest themed ancestor through a locator) or add a registered `data-testid`.
- Fixed in `75746bd`: `UiRoot` carries the registered `data-testid="ui-root"`, and the page object reads the theme from it.

**M4-14 (minor): stale architecture text for removed features.**

- Where: `docs/architecture.md:67` (`ui/` lists `DraftsBar`), `docs/architecture.md:328`
  (`--fd-clipboard-bg` among the semantic tokens).
- What is wrong: both were removed in item 21; neither exists in the code.
- Fix: remove them (and describe the drafts in the jobs corner).
- Fixed in `d2fbf53` (docs): both mentions removed, the drafts are described in the jobs corner. Docs only, no test.

**M4-15 (minor): the M4 acceptance criterion on multi-select still names Copy to and Move to.**

- Where: `docs/progress/m4-plan.md` acceptance criteria, fourth bullet.
- What is wrong: it requires "Copy to and Move to" in `e2e/mobile-multiselect.spec.ts`; item 20
  removed them and the spec now asserts they are absent (line 61). The criterion cannot be met as
  written.
- Fix: reword it to the owner's decision (Copy or Cut, then Paste here) and record the change.
- Fixed in `d2fbf53` (docs): the criterion names Copy or Cut, then Paste here. Docs only, no test.

**M4-16 (minor): R-B4 is tested below the route.**

- Where: `apps/server/src/transport/http/routes/upload-attempts.test.ts:8-58`.
- What is wrong: the three-failed-attempts test drives `runRemembered` with a function that throws
  directly; it never goes through `IdempotencyCache.run` or the upload route
  (`upload-route.ts:54-62`, `attempt.ran`).
- Why it matters: a change in how the cache passes a failure to waiting requests would go unseen.
- Fix: one route-level test with concurrent `PUT /fs/upload` under one key against a failing use
  case, or record in m4-plan item 8 that the unit test is the accepted scope.
- Fixed in `a77a605`: `upload-route.test.ts` sends three concurrent `PUT /fs/upload` under one key against a failing use case (each gets its own 507), then a retry writes and a replay returns the remembered answer; it fails if failures are remembered.

### Nit

- **M4-17**: `packages/web-core/src/layout/device-settings.ts:74-83`: the comment says a newer
  version "falls back to its default field by field"; the code returns all defaults for any
  version not in `READABLE_VERSIONS` (and the test expects that). Fix the comment. Fixed in `021ae77` (comment only, no test).

- **M4-18**: `packages/web-core/src/index.ts:216` exports the test fake `MemoryNavigationHistory`
  from the production entry; move it to a `testing` entry point as `application` does. Fixed in `e2c424e`: the new `@fdash-app/web-core/testing` entry holds it (allowed by `no-deep-imports`, with a rule test).

- **M4-19**: `WorkspaceLayoutStore` (`workspace/workspace-layout.ts:62`) and
  `DeviceSettingsStore` (`layout/device-settings.ts:57`) are ports outside `web-core/src/ports/`;
  move them or log the choice. Fixed in `e2c424e`: both live in `web-core/src/ports/`.

- **M4-20**: `packages/web-core/src/workspace/workspace-layout.ts:108-113`: the migration loop would
  spin forever on a step that does not raise `schemaVersion`; require progress or cap iterations. Fixed in `7244a87`: a step that does not raise `schemaVersion` ends the walk with `undefined`; test in `workspace-layout.test.ts`.

- **M4-21**: `packages/web-core/src/navigation/navigation-controller.ts:137-146`: a rejected
  `resolve` leaves `#resolving` true, so the address stops following the folder; clear it in
  `finally`. Fixed in `86ee05a`: a rejected resolve settles like an unresolved one; test in `navigation-controller.test.ts`.

- **M4-22**: `packages/web-core/src/workspace/trail.ts:112`: `source !== null` is always true
  (`MountDto.source` is not nullable); the walk up repeats `parentOf` in `commands/navigation.ts:42-56`. Fixed in `e7b1a06`: one `archiveHolder` used by the trail and `parentOf` (refactor; the trail and navigation tests cover it).

- **M4-23**: `packages/web-core/src/index.ts` is at about 298 counted lines of the 300 limit; split
  the barrel by area before the next addition. Fixed in `e2c424e`: `src/index.ts` re-exports one barrel per area.

- **M4-24**: stale comments: `apps/web/src/ui/layouts/shell-frame.tsx:6` ("the clipboard drafts"
  under the header), `apps/web/src/features/folder-picker/use-folder-picker.ts:13` and
  `e2e/pages/folder-picker.ts:3` ("Copy to, Move to"). Fixed in `021ae77` (comments only, no test).

- **M4-25**: `docs/testing.md:171`: `jobs-drawer` is listed as "planned (M3)" but used nowhere;
  mark it dropped. Fixed in `d2fbf53`: marked dropped; the registry parser test covers a planned sample (docs only otherwise).

- **M4-26**: `hasDraft` is computed twice: `apps/web/src/ui/app-shell.tsx:260` and
  `apps/web/src/ui/shell-dialogs.tsx:92`; pass one value. Fixed in `47b4f04`: the app shell computes it once and passes it to `ShellDialogs` (refactor, no new test).

- **M4-27**: item 23 and commit `a72657d` say "the header ... draws it", but the desktop header
  (`apps/web/src/ui/layouts/dual/desktop-header.tsx:21-30`) and the function-key bar draw text
  only. If that is intended (Total Commander style), fix the plan wording. Fixed in `35c4142` (owner decision 2026-12-20: icon and text): ui-kit `LeadingIcon` in the desktop header and the function-key bar; tests in `headers.test.tsx` and `ui-kit.test.tsx`; plan item 23 and brief 11.4 updated.

- **M4-28**: `packages/ui-kit/src/action-bar.tsx:135,156`: `aria-haspopup="dialog"` on Sort, More
  and the count, which open a `role="menu"` popover on fine input; use `"menu"`. Fixed in `d89189f`: `useMenuPopup` gives `menu` on fine and `dialog` on coarse input (where the menu is a sheet); tests in `m4-components.test.tsx`.

- **M4-29**: `apps/web/index.html:7`: `interactive-widget=resizes-content` keeps dialogs above the
  keyboard on Android Chrome and Firefox (tested by `e2e/mobile-keyboard.spec.ts`), but iOS Safari
  ignores it, so a bottom `Sheet` can be covered there. Fine if Android is the target; record it. Recorded in `d2fbf53` (decisions log): accepted for v1, Android is the phone target. Docs only, no test.

- **M4-30**: no test pastes one cut draft twice at the same time
  (`packages/application/src/use-cases/drafts.test.ts:147-172` runs them in sequence). The code is
  correct (`consumeDraft` on the coordinator chain); add a `Promise.all` test against regressions. Added in `bc34aae`: a `Promise.all` test of two pastes; one becomes the job, the other gets `INVALID_TRANSITION`. Test only; it passes on the existing code, as the finding expected.

- **M4-31**: the default browsing list of the action bar
  (`packages/web-core/src/commands/action-bar-order.ts:25-40`) still starts with `view.refresh`,
  `view.toggleHidden` and `view.sortMenu`, which the owner called redundant in More. The list is
  user-ordered now; confirm the defaults with the owner. Fixed in `213d45e` (owner decision 2026-12-20): Paste (with a draft), New folder, Select all, Sort, Refresh first, Show hidden files last; stored orders are kept, selection mode unchanged; tests in `action-bar-order.test.ts`, `action-bar.test.ts`, `menus.test.ts`, `action-bar-dialog.test.tsx` and the mobile e2e; brief 11.7 item 7 and the decisions log updated.

## Acceptance criteria

| Criterion (m4-plan)                                                                                                                                                                                            | Status                        | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mobile Playwright suite passes on the emulated Android profile (paging, phantom pages, direction lock, edge exclusion, long-press selection, action bar, drag to tab, tab and path bar menus, pull to refresh) | Met (M4-1 fixed in `855dcfa`) | `playwright.config.ts:27` (`android-chromium`, Pixel 7); `e2e/mobile-paging.spec.ts` (paging, neighbours, phantom New tab and Bookmarks), `mobile-thresholds.spec.ts` (lock angle, 1 px edge, pull threshold, long-press time), `mobile-gestures.spec.ts` (direction lock, edge, pull to refresh), `mobile-selection.spec.ts` (long-press, ranges, action bar), `mobile-menus.spec.ts` (drag to tab, tab menu, path bar menu), `mobile-action-bar.spec.ts`; CI green on the parent commit. The two-finger case of M4-1 is now covered by `mobile-gestures.spec.ts`. |
| Resizing a desktop window across the breakpoint keeps all tabs and selection                                                                                                                                   | Met                           | `e2e/desktop-resize.spec.ts`: 1200 to 900 (hysteresis) to 820 to 1000 px; tabs, active tab, selection and cursor asserted in both layouts.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The app never scrolls or overflows as a whole (owner)                                                                                                                                                          | Met                           | `e2e/page-overflow.spec.ts` (roots, deep paths, notices, jobs, drafts, every dialog, menus, folder picker) including a probe that the check catches an overflowing shell.                                                                                                                                                                                                                                                                                                                                                                                           |
| Multi-select and its actions on a phone are reliable (owner, item 11)                                                                                                                                          | Met (wording fixed, M4-15)    | `e2e/mobile-multiselect.spec.ts`: icon taps, copy and cut with paste, no Copy to or Move to in More, delete, rename, open during selection, drag to a tab with copy and move, 5000 entries; results checked on disk. The `--repeat-each=10` run was not repeated in this review.                                                                                                                                                                                                                                                                                    |

## Work items

| #                                            | Status      | Evidence or finding                                                                                                                                                              |
| -------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 CI                                         | Done        | test suites split (`tooling/architecture/src/test-suites.test.ts`).                                                                                                              |
| 2 Drafts, tab sets, bookmarks                | Done        | use cases on the coordinator chain, revisions with `CONFLICT`, owner-only events, deny-all probes in `access.test.ts`, routes through `registerRoute` (idempotent). M4-5, M4-30. |
| 3 web-core models                            | Done        | layout policy, gestures, single layout, phantom pages, selection, `TargetResolver`, action bar, clipboard, each with unit tests. M4-2.                                           |
| 4 Clipboard, drag, tab sets, device settings | Done        | M4-7.                                                                                                                                                                            |
| 5 Single layout                              | Done        | M4-1, M4-8.                                                                                                                                                                      |
| 6 PWA                                        | Done        | network-first service worker, offline cache only, old caches dropped; `share_target` with the folder picker (`e2e/pwa.spec.ts`).                                                 |
| 7 Tests                                      | Done        | see acceptance criteria.                                                                                                                                                         |
| 8 R-B1, R-B4                                 | Done        | R-B1: `waiting` progress never stored, tested. R-B4: M4-16.                                                                                                                      |
| 9 Review, tag, preview                       | This review |                                                                                                                                                                                  |
| 10 Styling                                   | Done        | `styling.test.ts`, `theme-tokens.test.ts`, only `theme.css`; M4-8.                                                                                                               |
| 11 Phone UI after MiXplorer                  | Done        |                                                                                                                                                                                  |
| 12 Unix-like path text form                  | Done        | property tests (round trip, injectivity, names with `/`, `:`, invalid UTF-8), SQLite migration 1 to 2 with a v1 database test, ADR-0004 amended.                                 |
| 13 Maintainability                           | Done        | `LAYOUTS`, `max-lines` with exemptions, `layout-selection.test.ts`; M4-9, M4-23.                                                                                                 |
| 14 TC-style rows, tokens                     | Done        | contrast and palette-use tests.                                                                                                                                                  |
| 15 URL routing and back                      | Done        | M4-6, M4-21.                                                                                                                                                                     |
| 16 Desktop mouse                             | Done        | pointer policy with both modes tested; `e2e/desktop-mouse.spec.ts`, `desktop-splitter.spec.ts`.                                                                                  |
| 17 Hotlist and jobs corner                   | Done        | `e2e/desktop-hotlist.spec.ts`, `desktop-jobs-corner.spec.ts`, `mobile-hotlist-jobs.spec.ts`; header test asserts no Bookmarks or Jobs button. M4-11.                             |
| 18 Shortcuts page                            | Done        | `e2e/desktop-shortcuts.spec.ts`; reserved chords refused, conflicts asked. M4-3.                                                                                                 |
| 19 Workspace restore                         | Done        | `WorkspaceLayoutStore` v1 with migration steps and defensive decoding; `e2e/desktop-workspace-restore.spec.ts`, `mobile-workspace-restore.spec.ts`. M4-4, M4-20.                 |
| 20 Copy to and Move to removed               | Done        | no `file.copyTo`/`file.moveTo` in the registry, menus or i18n; leftovers only in comments (M4-24) and the plan's criterion (M4-15); stale stored shortcuts (M4-3).               |
| 21 Drafts as jobs                            | Done        | "Not started" with Paste here and X; counts kept apart; no `ClipboardBar`, `DraftsBar` or `--fd-clipboard-bg` in code. Docs: M4-14.                                              |
| 22 User-ordered action bar                   | Done        | user settings v2 with a v1 decode test; unknown ids and duplicates dropped, missing appended, per mode; bar and More split one list. M4-10, M4-12, M4-31.                        |
| 23 Icons for every action                    | Done        | `COMMAND_ICONS`, ui-kit `Icon`, tests for missing and distinct icons. M4-27.                                                                                                     |

## Checklist

1. Acceptance criteria: see the table (M4-1 and M4-15 fixed in the fix pass).
2. Hard constraints of brief 2, 4 and 15: hold; no long operation moved into the server; drafts
   paste through plans and jobs.
3. dependency-cruiser: passes inside `pnpm check`, no new exceptions (`dependency-cruiser.config.mjs`
   unchanged in its rules; `knip.json` only adds the service worker entry).
4. Change scenarios: not worse. Paths stay structured on the wire and in storage (the new text form
   is for display and URLs only); new per-user records carry `ownerId`; the path prefix case is
   M4-6.
5. Tests test behaviour: yes in the parts read; gaps M4-16, M4-30.
6. Security (brief 12): new routes go through the same origin, header and idempotency checks; no
   file content in JSON messages.
7. No `any`, no `@ts-ignore`; the 10 new suppressions all carry a reason.
8. UI tests: page objects only, no `waitForTimeout`, the `data-testid` registry matches the code
   (`testids.test.ts`); M4-13, M4-25.
9. Documentation: mostly current; M4-14, M4-15, M4-17, M4-27.
10. No new process link outside `MessageTransport`.
11. Every new use case checks `AccessPolicy` and has a deny-all probe; new mutating routes use
    `Idempotency-Key`.
12. Stored formats: user settings v2 (v1 decode test), tab sets v2 (v1 test), bookmarks v1, device
    settings v3 (v1 and v2 decode tests), workspace layout v1 with migration steps, SQLite step
    paths migration 1 to 2 (v1 database test). New contract schemas convert to JSON Schema
    (`json-schema.test.ts`). M4-5.
13. Process tests 10 times: not repeated in this pass (no process code changed beyond R-B1).
14. Rust option: wire formats stay JSON with versioned payloads; e2e black-box.
15. Scattering: M4-7, M4-26.
16. No component branches on layout or input outside the allow-lists; one stale entry (M4-9).

No em dashes in any file changed in M4. Every production file is within 300 counted lines.

## Recheck of late M4 work (2026-12-20)

A recheck of the drag and drop and dropped-upload work (`6677e54` and the commits after it).

| ID   | Severity | Finding                                                                                                                                                                           | Status                                              |
| ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| R4-1 | major    | Reading a dropped folder could reject (unreadable file or subfolder, errors in `entry.file` or `readEntries`); the drop's promise was left unhandled, nothing uploaded, no notice | Fixed in `f4f184f`                                  |
| R4-2 | major    | `uploadBusy()` was checked once before the slow read and the folder jobs: a second drop meanwhile passed and its files were silently not uploaded; the busy return was silent too | Fixed in `f4f184f`, `9af251d`                       |
| R4-3 | minor    | A root row of the roots overview resolved to the root's folder, though brief 11.5 refuses every drop on the overview                                                              | Fixed in `ae4ed9b`                                  |
| R4-4 | minor    | A row drop target was an index resolved at drop time: a listing refresh during the hover sent the drop to a neighbouring folder                                                   | Fixed in `d3dbc3d`                                  |
| R4-5 | minor    | Dragging a single unmarked row cleared the whole selection after submit, in whatever tab was active by then                                                                       | Fixed in `1651556`                                  |
| R4-6 | minor    | Decisions in `DragLayer`: Shift only for the mouse, transfer at once or ask, `canMove` recomputed as `isWritable(from)`                                                           | Fixed in `f93d973`                                  |
| R4-7 | minor    | Each missing dropped folder was its own new-folder job, polled every 100 ms; empty dropped folders were never created; an existing file of a folder's name was used as the folder | Fixed in `a6e7606`, `f9bfc3c`                       |
| R4-8 | minor    | Missing tests: `DragLayer` with a fake `DragEnvironment`, `useFileDrop`, `useDropActions`, the browser reader, an e2e drop of a nested folder                                     | Fixed in `89fa933`, `f4f184f`, `59ffe5e`, `324d9e7` |
| R4-9 | minor    | `density-tokens.test.ts` asserted the path row height for the compact density only                                                                                                | Fixed in `23c02b5`                                  |
