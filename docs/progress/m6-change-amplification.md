# M6 item 18: change amplification findings

Owner 2026-12-22: a small change must touch one place, and a check keeps the coupling from
returning (maintainability first). This lists what the review found and the plan for each item.
A: the worst places, fixed first; B: further places, planned after A.

| #   | Finding                                                                                                                                                                                                                                                                                                                                           | Status                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A1  | Viewer page shell copied three times: the HTML, CSS, boot code, Vite config and file URL refresh of the built-in viewer pages diverged.                                                                                                                                                                                                           | Done 2026-12-23 (SDK page shell, `plugin-pages.test.ts`) |
| A2  | Plugin version written twice, in `manifest.json` and `package.json`.                                                                                                                                                                                                                                                                              | Done 2026-12-23 (manifest only, `plugin-pages.test.ts`)  |
| A3  | Input mode as many types, names and defaults (`"fine" or "coarse"` literals, `pointer` beside `input`, the default "fine" twice, a direct comparison in `viewers.ts`, `Dialog` used directly in 11 apps/web files instead of `Modal`, which decides dialog or sheet). Decided: `Modal` everywhere except listed exceptions, each with its reason. | Done 2026-12-23 (`layout-selection.test.ts`)             |
| A4  | Hand-built `BrowseContext` fixtures in about 13 tests.                                                                                                                                                                                                                                                                                            | Done 2026-12-23 (decisions-log)                          |
| A5  | Job action tables: the names, lead glyphs and text buttons of core job commands in three apps/web tables (`NAMES`, `LEADS`, `ACTIONS`) apart from the module model, with a silent fallback to the raw id.                                                                                                                                         | Done 2026-12-23 (decisions-log)                          |
| A6  | Module leaks: a core table mapped the `tabSet` namespace to a shortcuts group, and core tests named module commands (`tabSet.undo`, `tabSet.save`).                                                                                                                                                                                               | Done 2026-12-23 (decisions-log)                          |
| B1  | Settings fields spelled out in several places.                                                                                                                                                                                                                                                                                                    | Done 2026-12-23 (`settings-fields.test.ts`)              |
| B2  | Shell dialogs as six booleans.                                                                                                                                                                                                                                                                                                                    | Done 2026-12-23 (`dialog-flags.test.ts`)                 |
| B3  | Module menus rebuild command items by hand.                                                                                                                                                                                                                                                                                                       | Done 2026-12-23 (`command-items.test.ts`)                |
| B4  | About 50 files read `tab.location` directly; first step of ADR-0038: `folderOf(tab)`.                                                                                                                                                                                                                                                             | Done 2026-12-23 (`tab-folder.test.ts`)                   |
| B5  | `AppShell` and `useShellContext` are hubs; `places` sits in the generic `LayoutProps`.                                                                                                                                                                                                                                                            | Done 2026-12-23 (`layout-props.test.ts`, hub budget)     |
| B6  | `docs/architecture.md` is too detailed: it changes in about a third of the commits.                                                                                                                                                                                                                                                               | Done 2026-12-23 (`architecture-doc.test.ts`)             |
| B7  | A hand-written client method per route.                                                                                                                                                                                                                                                                                                           | Done 2026-12-23 (`derived-client.test.ts`)               |

## Done

- A4: tests build a `BrowseContext` with `fakeBrowseContext(overrides)` from web-core's `testing`
  entry (`packages/web-core/src/testing/fake-browse-context.ts`), which holds the default of every
  required field; a test names only the fields it works with (overrides typed `Partial<BrowseContext>`,
  so a misspelt field fails to compile) and spreads the fields of a wider context (`FileContext`,
  `TabMenuContext`) beside it. The 13 tests that built it by hand use it. Check:
  `tooling/architecture/src/browse-context-fixtures.test.ts` fails on an object literal with both
  `pageSize` and `rowsOf` in a test or test support file outside that builder (not on the
  overrides passed to `fakeBrowseContext`), with a proof that it fails on a violation.
- A5: every job action, the core's and the modules', is a `JobActionContribution` in web-core
  (`packages/web-core/src/jobs/job-actions.ts`); apps/web looks it up by command id (`jobAction`,
  `jobActionLook`, `jobActionTextKey`), which throws on a command without one. Check:
  `packages/web-core/src/jobs/job-actions.test.ts` covers every command a tile (each job status,
  with and without a question, and the waiting tile), a row or a card can show.
- A6: a command declares its keyboard shortcuts group (`Command.shortcutGroup`); the core's
  namespace table knows no module. Check: `tooling/architecture/src/module-leaks.test.ts` fails
  on a module's command id or module-only namespace named in any source, test or e2e file outside
  the module, with a proof that it fails on a violation.
- A3: the input is decided once (web-core `decideInput`, `InputMode`) and every choice that depends
  on it sits in one place: in web-core `renameUi` (inline or dialog), `needsTouchLayout` (viewers
  without touch layouts left out, used by `viewersFor` and so by the File types page) and
  `DEFAULT_INPUT` (when clauses without an input; the only default, the shell's command context
  always carries the input); in ui-kit `Modal`, `Menu` and `FileList`. apps/web passes `InputMode`
  as `input` (no `pointer` beside it; `pointer` stays only as the plugin wire field and when key of
  the contract), and shows its 12 former `Dialog`s (11 files plus the tab sets module) as `Modal`,
  which gained `role` (alertdialog) and `wide`; on coarse input they are now bottom sheets.
  Checks in `tooling/architecture/src/layout-selection.test.ts`: the input rule also scans
  web-core and fails on a spelt-out input name (`"fine" | "coarse"`, a `?? "fine"` default) outside
  the allow-list; a new rule fails on importing `Dialog` or `Sheet` from ui-kit in apps/web outside
  `DIALOG_ALLOW_LIST` (empty), each proven to fail on a violation.
- B1: the settings the dialog edits are data in web-core (`packages/web-core/src/settings/`):
  `USER_SETTING_FIELDS` and `DEVICE_SETTING_FIELDS` (next to `DeviceSettings`) list each field's key, label string and, for
  a choice, its options with their strings (option values typed against the setting). The dialog
  draws them with one control (`apps/web/src/ui/setting-field.tsx`), its draft is the shown and the
  edited settings (`SettingsDraft { shown, user, device }`), the patch and "device changed" come
  from `changedSettings`, and `decodeDeviceSettings` reads a stored device choice by the same
  options. A new choice setting is its type, its default and one table line plus its strings
  (before: also a state hook, a draft field, a patch line, a comparison, a select with options and
  a list of allowed values for the decoder). Check: `tooling/architecture/src/settings-fields.test.ts`
  fails when a file of the settings editor names a field of the tables or spells out an `<option>`
  outside the generic control, proven on a violation. Not changed: the default user settings
  still exist twice, in `application` (server) and `apps/web` (`DEFAULT_SETTINGS`, until loaded),
  as apps/web may not import `application`.
- B2: the shell's dialogs are one value: `ShellDialog` (`"settings" | "about" | SettingsPage`) in
  `apps/web/src/features/shell/use-shell-dialog-actions.ts`, with `open` (the dialog shown or
  `null`), `openPage(page, draft)` and `closePage()` for the pages the settings dialog gives way to,
  and `SETTINGS_PAGES` (their order and button strings), from which the settings dialog draws its
  page buttons and calls `onOpenPage(page, draft)` (before: four `onOpen<Page>` props, four pairs
  of open and close functions and six booleans, each also listed in `shellDialogOpen`, which is now
  `open !== null`). A new page is a member of `SettingsPage`, a line in `SETTINGS_PAGES` and its
  view in `ShellDialogs`. Check: `tooling/architecture/src/dialog-flags.test.ts` fails on a React
  state named `<something>Open` in apps/web production code, proven on a violation and on the old
  hook (six violations).
- B3: a module shows a command as an item through `commandItem(host, commandId, { id, label,
  extra, separatorBefore })` (a `MenuItem` or a menu item's trailing button) and
  `commandChoiceAction` (a button after a choice, which runs the command) in
  `apps/web/src/modules/command-items.ts`; the icon and whether the command can run come from the
  command there. The hotlist menu, the tab sets menu and places choices, the bookmarks section and
  Clear finished use them (before: each read `commandState` and spelt out `icon`, `disabled`, the
  `Glyph` and the run). Check: `tooling/architecture/src/command-items.test.ts` fails, in a module's
  production code, on reading `commandState` and on an object literal with both `icon` and
  `disabled`, proven on a violation and on the three old files.
- B4: code outside the workspace model reads the folder a tab shows only through
  `folderOf(tab)` (and `tabFolders(tabs)` for the folders of several tabs, roots overview left
  out) in `packages/web-core/src/workspace/workspace-state.ts`; 34 production files of web-core
  and apps/web moved to it. It is the first step of ADR-0038: when a tab becomes
  `{ id, kind, data }`, `folderOf` asks the tab's kind and a tab of another kind answers the folder
  it belongs to, so its callers stay. It takes `Pick<TabState, "location">` today. Check:
  `tooling/architecture/src/tab-folder.test.ts` fails on `.location` read from a value that names a
  tab (an identifier containing "tab", `activeTab(...)`, `findTab(...)`, `...tabs[i]`) in
  production code of web-core and apps/web outside `packages/web-core/src/workspace/`, proven on a
  violation and on the old tree (over 40 reads). Syntactic, so a tab held in a variable named
  otherwise is not seen (the one such variable, `previous` in `navigation/replay.ts`, is now
  `previousTab`); tests may still read the field.
- B5: `places` left the generic `LayoutProps`: the shell keeps which of a layout's own views is
  shown as one generic slot, `LayoutProps.surface` (`useLayoutSurface`, web-core `LayoutSurface`,
  today `"places"`), and the command context's `showSurface(surface)` replaced
  `showPlacesDrawer`. The hubs are split by meaning: `useShell` (`features/shell/use-shell.ts`)
  wires the shell's state and services and `AppShell` only draws them (300 to 148 lines of code);
  `useShellContext` (284 to 194) takes the jobs panel as one `corner` and the views it opens as one
  `ShellViews` group instead of 16 separate dependencies, with its job part in `job-context.ts`
  and the core's command list in `core-commands.ts`. Checks: `max-lines` holds the four hub files
  (`app-shell.tsx`, `use-shell.ts`, `use-shell-context.ts`, `layout-props.ts`) to 220 lines of
  code (`eslint.config.mjs` `HUB_FILES`, proven in `max-lines.test.ts`), and
  `tooling/architecture/src/layout-props.test.ts` fails on a `LayoutProps` field named after one
  layout's part (a drawer, a pager, `places`), proven on a violation. No other agent had split
  `app-shell.tsx` when this started (checked with `git log --all`).
- B7: the client's JSON route calls are derived from the contracts' `routes` table. contracts
  gains `RouteRequest<C>` (params, query and body as their schemas' inputs, each required only
  when the schema needs a value, and the revision as the contract asks for it) and exports
  `JsonRouteName`/`StreamRouteName` (core-api re-exports them). web-core's `CoreClient` extends the
  mapped `RouteCalls` (`(request, options?) => ClientResult<RouteResponse>` per JSON route, named
  like it); written by hand stay only what is not a JSON call (URLs, raw uploads, events) and
  `pluginFileUrl` (`HAND_WRITTEN_ROUTES`: it turns a token into a URL). apps/web
  `routeCalls(caller)` (`infrastructure/route-calls.ts`) builds the calls by looping over `routes`;
  `createHttpCoreClient` (replacing the `HttpCoreClient` and `HttpPluginCalls` classes) spreads them
  over a `RouteCaller`, and the desktop client is the same factory over its `PortRouteTransport`.
  About 60 call sites now pass the request (`client.cancelJob({ params: { id } })`). A new route is
  its contract and its handler; the client method exists. Check:
  `tooling/architecture/src/derived-client.test.ts` fails on a `CoreClient` member named like a
  JSON route (other than `HAND_WRITTEN_ROUTES`) and on a `call(routes.<json route>, ...)` outside
  `route-calls.ts`, proven on the old pattern; `route-calls.test.ts` proves one call per JSON route.
  Type cost, measured because ESLint ran out of its 3 GB heap with it: the mapped types are not the
  cause (apps/web: 200,774 types and 737,579 instantiations with them, 200,960 and 739,122 before;
  lint time the same within noise). ESLint held 3,015 MB live before and 3,080 MB with B7, so dev
  itself was at the limit; the lint now runs in two processes (docs/testing.md "Type-aware lint").
- B6: `docs/architecture.md` is an overview (processes, packages, request path, boundaries, build and
  delivery) that links one file per topic in `docs/architecture/` (19 topics and `packages.md`, the
  detailed package table). The text moved unchanged, only heading levels and references between
  sections were adapted; every line of the old document was compared with the new files. Before:
  1,746 lines with table rows of 10 KB, which every change touched. Check:
  `tooling/architecture/src/architecture-doc.test.ts` fails on an overview over 300 lines, a line
  over 400 characters, a topic file it does not link and a link to a missing one, proven on a
  violation.
