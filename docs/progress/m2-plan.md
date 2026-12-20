# M2 plan: desktop UI, read-only

Status: in progress.

## Acceptance criteria (brief section 16)

- [ ] The Playwright keyboard suite passes in Chromium (desktop profile).

## Work items

| #   | Item                                                                                                                                                                                                                                                                     | Status  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| 1   | `web-core/workspace`: model aligned with brief 11.2 (tab history back and forward, sort, view mode, show hidden, locked, cursor as a name), reducers with property tests for the invariants (F-26)                                                                       | planned |
| 2   | `web-core/listing`: pure view of a listing (hidden filter, sort by name, extension, size and modification time with folders first, display rules for escaped names, G46), cursor moves (up, down, page, home, end), range selection, quick search                        | planned |
| 3   | `web-core/keymap`: canonical chords from `KeyboardEvent.code`, default desktop keymap (brief 11.4, read-only commands), user overrides from settings, conflict detection, text-input rule (only Escape)                                                                  | planned |
| 4   | `web-core/commands`: navigation, selection, tabs, panels, sort, hidden files, refresh, download; `when` conditions; registry used by keys, function-key bar and menus alike                                                                                              | planned |
| 5   | Settings: `UserSettingsRepository` on the atomic JSON store (`/config/users/<userId>/settings.json`, versioned format, revision), `GetSettings` and `UpdateSettings` use cases with access probes, HTTP routes with `If-Match`/`ETag`, `CONFLICT` handling in the client | planned |
| 6   | Web app: `features/` (panel, tabs, settings) with TanStack Query hooks (F-16), `ui/` shell; ui-kit components (tab strip, path bar with breadcrumbs, virtualized details list with listbox semantics and roving focus, status line, function-key bar)                    | planned |
| 7   | i18next with English strings; dates and sizes through `Intl`; tolerant client parsing of additive fields (G34)                                                                                                                                                           | planned |
| 8   | Download through `contentUrl`; reload offer when the server reports a new build; no SPA fallback for missing asset chunks (G40)                                                                                                                                          | planned |
| 9   | Playwright keyboard suite (page objects only): navigation, tabs, panel switch, selection, sort, quick search, hidden files, F-key `preventDefault`, download, settings conflict                                                                                          | planned |
| 10  | Review per `review-checklist.md`, fixes, tag `m2-done`, push, refresh the preview                                                                                                                                                                                        | planned |

Carried over: G36 (start id in `hello` and `welcome`) belongs to the WebSocket, which arrives in M3;
it moves there. M1-17 (inline PDF under the sandbox CSP) is checked in item 9.

## Risks

| Risk                                                    | Mitigation                                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Large listings stutter in React                         | Sorting and filtering in pure functions, memoised per listing; virtualised rows; measure in item 9. |
| Keyboard handling leaks into components                 | One key listener in the shell maps chords to command ids; components only render and dispatch.      |
| Browser-reserved shortcuts (F3, F5, F7) break the suite | `preventDefault` for mapped function keys, verified in Chromium by the suite.                       |
