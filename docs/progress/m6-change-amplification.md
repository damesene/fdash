# M6 item 18: change amplification findings

Owner 2026-12-22: a small change must touch one place, and a check keeps the coupling from
returning (maintainability first). This lists what the review found and the plan for each item.
A: the worst places, fixed first; B: further places, planned after A.

| #   | Finding                                                                                                                                                                                                                                                                                                                                           | Status                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A1  | Viewer page shell copied three times: the HTML, CSS, boot code, Vite config and file URL refresh of the built-in viewer pages diverged.                                                                                                                                                                                                           | Done 2026-12-23 (SDK page shell, `plugin-pages.test.ts`) |
| A2  | Plugin version written twice, in `manifest.json` and `package.json`.                                                                                                                                                                                                                                                                              | Done 2026-12-23 (manifest only, `plugin-pages.test.ts`)  |
| A3  | Input mode as many types, names and defaults (`"fine" or "coarse"` literals, `pointer` beside `input`, the default "fine" twice, a direct comparison in `viewers.ts`, `Dialog` used directly in 11 apps/web files instead of `Modal`, which decides dialog or sheet). Decided: `Modal` everywhere except listed exceptions, each with its reason. | Planned, after the content probe work merges             |
| A4  | Hand-built `BrowseContext` fixtures in about 13 tests.                                                                                                                                                                                                                                                                                            | Done 2026-12-23 (decisions-log)                          |
| A5  | Job action tables: the names, lead glyphs and text buttons of core job commands in three apps/web tables (`NAMES`, `LEADS`, `ACTIONS`) apart from the module model, with a silent fallback to the raw id.                                                                                                                                         | Done 2026-12-23 (decisions-log)                          |
| A6  | Module leaks: a core table mapped the `tabSet` namespace to a shortcuts group, and core tests named module commands (`tabSet.undo`, `tabSet.save`).                                                                                                                                                                                               | Done 2026-12-23 (decisions-log)                          |
| B1  | Settings fields spelled out in several places.                                                                                                                                                                                                                                                                                                    | Planned                                                  |
| B2  | Shell dialogs as six booleans.                                                                                                                                                                                                                                                                                                                    | Planned                                                  |
| B3  | Module menus rebuild command items by hand.                                                                                                                                                                                                                                                                                                       | Planned                                                  |
| B4  | About 50 files read `tab.location` directly; first step of ADR-0038: `folderOf(tab)`.                                                                                                                                                                                                                                                             | Planned                                                  |
| B5  | `AppShell` and `useShellContext` are hubs; `places` sits in the generic `LayoutProps`.                                                                                                                                                                                                                                                            | Planned                                                  |
| B6  | `docs/architecture.md` is too detailed: it changes in about a third of the commits.                                                                                                                                                                                                                                                               | Planned                                                  |
| B7  | A hand-written client method per route.                                                                                                                                                                                                                                                                                                           | Planned                                                  |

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
