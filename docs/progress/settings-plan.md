# Settings: plan of the redesign

Design of 2026-12-26 for the owner's request of 2026-12-25. Decisions about values and devices are in ADR-0053, writing from a page in ADR-0052.

**Built** (2026-12-26, steps 1 to 10); how it is now is in `docs/architecture/settings.md`. Section 1 describes fdash 0.10.0.

## 1. Today

Measured on 0.10.0, headless, 1280x800, 1920x1080, 900x700 and 390x844, both themes.

- Every page is a column 448 px wide, also on 1920 px. The height follows the content: 298 px for the settings of a plugin, 786 px for the page before it, 1,066 px on the large screen.
- Settings opens another dialog in its place for shortcuts, action bar, plugins and file types, and that one a third for a plugin.
- An installed plugin takes 107 px or more: name, description, "Enabled", permissions and a row of buttons. Five and a half fit on 1280x800.
- "This device" is a box under four buttons; what is kept where has to be known. There is no search, no reset (but for shortcuts) and no explanation of a setting.

| Setting                                                                                        | Stored                       | Read by                         | For the phone                     |
| ---------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------- | --------------------------------- |
| Theme, dates, sizes, hidden files in new tabs                                                  | server, user                 | web                             | yes                               |
| Sort and view of new tabs, answer for existing files, home folder                              | server, user                 | web; the first three have no UI | yes                               |
| `newTabLocation`                                                                               | server, user                 | nobody                          | not shown                         |
| Shortcuts, viewers by extension                                                                | server, user (records)       | web                             | yes, by entry                     |
| Action bar                                                                                     | server, user                 | web, on a phone                 | yes                               |
| Layout, input, touch sizes, mouse selection, right button, start of swiped tabs, drop on touch | browser                      | web                             | yes, moves to the server          |
| Thumbnails (module)                                                                            | browser                      | web                             | yes, moves to the server          |
| Splitter, last drop choice, size of detached windows, workspace                                | browser                      | web                             | no setting, stays                 |
| Image viewer: size on small and on large screens                                               | server, plugin               | its page                        | yes, becomes one field            |
| Shelve Movies: language; Shelve Music has none                                                 | server, plugin               | its server code                 | yes                               |
| Shelve Movies: TMDB key (secret)                                                               | server, plugin               | its server code                 | no setting: "Keys" of the plugin  |
| Plugin on or off, installed, version, source                                                   | server, state of plugins     | core                            | no setting: page Plugins          |
| Bookmarks, tab sets                                                                            | server, user data (ADR-0032) | web                             | content, stays where it is used   |
| Roots, limits, ports, log level, `desktop.drives`                                              | `fdash.toml`, environment    | core                            | not shown today, not part of this |

The other built-in plugins have no settings. The desktop app has none beside its `fdash.toml`.

## 2. The window

**A window over the panels**, 64 by 44 rem at most, always as large as the screen allows and never as its content. Left the categories with the search, right the page, below a
strip of fixed height. On touch it fills the screen; when it is narrow, the list comes first and then a page with a way back.

Compared with **a tab of a kind of its own** (ADR-0038): a tab stays open beside a folder, can be detached and needs no backdrop. But in two panels it gets half of
the width, 640 px on 1280, too little for both columns; it could be open twice; Escape, the function keys and the action bar belong to files there; and
a detached window has no panels to open it in. Settings are opened, changed and closed. The content does not know its frame, so a tab can come later.

```
Appearance           Colours; Formats
Files and tabs       Lists; New tabs; Copying and moving
Layout and input     Window; Mouse; Touch
Keyboard shortcuts   by group, as today
Action bar           browsing; selection
File types           viewers by extension; known types
---
Plugins              Installed; Available; one page per plugin
About fdash
```

- **The switch** stands at the right of a page's title and keeps its position when the category changes. Pages without settings (Plugins, About) have none there. A plugin's page has facts,
  "Keys" and "Settings", and the switch is in the heading of "Settings". So nothing is greyed out and nothing needs an explanation.
- It starts with the set of the device: Phone on a phone, else Everywhere, the same rule as a viewer's button.
- **A row:** name and one line of explanation left, control right in a column of fixed width, before it the place of the reset button, empty until there is something to reset. In Phone
  a changed row has the mark "Phone", says the value of Everywhere, and the button puts it back. In Everywhere it says "Phone: Comfortable", which leads there; the button puts back the default.
- **Saving at once**, for everything. The values already apply before the core answers; viewers and plugins being switched on save at once too; a draft would have to
  cope with two sets and with changes from other windows; reset replaces Cancel. Texts and numbers are saved on Enter and on leaving the field; an invalid one stays, with
  the reason, and is not saved. A key is saved with its own button. A failure stands at its row with "Try again". The strip below says "Saved".
- **Search** over names, explanations, choices, sections and plugins, in the app's language, without accents. The results are the rows themselves, under their category; the categories show counts. Pages and commands are found by title.
- **Plugins:** 48 px each: name, version, one line, an update or a state if there is one, the switch, a way in. Uninstall only on the page of an installed plugin.
  A quiet label "Built in" stands after the version of every built-in plugin (owner 2026-12-26), part of what a screen reader says and found by the search; other plugins have none, their source is on their page.
  Those with an update come first, in an order that does not change while the page is open. The restart stands in the strip below, not above the list.
- **Keyboard:** the focus starts in the search on a mouse, on the heading on touch. Ctrl+F goes to the search, up and down through the categories, Escape first clears the search, then closes. Back on a phone goes one step.
- **Screen readers:** a dialog with a navigation (`aria-current`), headings, the switch as a radio group "Values for", rows with their explanation and "Changed for the phone, everywhere Compact", "Saved" said politely.

**200 settings:** categories take about ten sections each, search is the fast way, plugins add no category. A new category is one entry of data.

## 3. How it is built

- contracts: `defineSettings` for the app and for each module; one check for app and plugin values. web-core `settings/`: categories, sections and rows as data, `effectiveValues`, `deviceKind`,
  the search index and `SettingsEdit` (what a change sends). No React. A later app in another framework needs only the drawing (owner, 2026-12-25).
- Plugin fields become the same rows from their form schema, so one component draws all.
- `CoreModule.deviceSettings` became `settings` with a category and a section. A removed module takes its settings along; stored values stay untouched.
- ui-kit: `SettingsFrame` (two columns or one by its own width, no question about the layout), `SettingRow`, `Switch`, `SegmentedChoice`.

## 4. Steps

S is under 300 changed lines, M 300 to 1,000, L 1,000 to 2,000; guesses. Each can be merged alone with `pnpm check` green.

| Step | Who | What                                                                                                                                                                | Needs           | Size |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---- |
| 1    | A   | Contracts of ADR-0053 and ADR-0052 in one go: declarations, `sets`, header, event, frame messages, versions, generated Rust; the core answers empty sets            |                 | M    |
| 2    | A   | Core: storage and migrations, both `PATCH` with a set, `GET /plugins/settings`, event; conformance cases                                                            | 1               | L    |
| 3    | A   | Core: kind of device through calls, columns, tasks and the desktop channel; `settings.get`; conformance with JavaScript and WebAssembly                             | 2               | M    |
| 4    | B   | ui-kit: the four primitives with tests and tokens                                                                                                                   |                 | M    |
| 5    | B   | The window with pages, search and saving at once, on data in web-core, the old pages inside                                                                         | 1, 4            | L    |
| 6    | B   | Plugins: list, page of a plugin, tab of the module, restart in the strip                                                                                            | 5               | M    |
| 7    | C   | web-core: `deviceKind`, `effectiveValues`, set of a change; the app reads its settings through them; the browser's settings move, with the copy for the first paint | 1, live after 2 | M    |
| 8    | C   | Frame host: `settings.set`, `device`, `shown`, following the event; SDK, image viewer with one field, `docs/plugins.md`                                             | 7               | M    |
| 9    | B   | The switch in the window, marks and reset                                                                                                                           | 2, 5, 7         | S    |
| 10   | B   | Remove the old dialogs, end-to-end tests, architecture files, changelog                                                                                             | all             | M    |

**Files, so that three can work side by side after step 1:**

- **A:** `packages/contracts/`, `rust/`, `tooling/conformance/`, `tooling/rust-codegen/`.
- **B:** `packages/ui-kit/`, `apps/web/src/ui/`, `apps/web/src/modules/plugin-repositories/`, `packages/web-core/src/settings/view/`, `e2e/`.
- **C:** the rest of `packages/web-core/src/`, `apps/web/src/features/`, `apps/web/src/infrastructure/`, `packages/plugin-sdk/`, `plugins/image-viewer/`.
- Shared: `apps/web/src/i18n/en.ts` (B; C sends strings), `docs/` and `CHANGELOG.md` (each its lines, at the merge).

Until step 9 the app behaves as today with empty sets, so a night that ends early leaves something that can be merged.

## 5. Risks

- Step 1 changes the same version files as the large text viewer (ADR-0051): whoever merges second runs `pnpm api:update` again.
- Many end-to-end specs open Settings, press Save and look for a dialog per page. The page objects hide it; `settings-dialog.ts` and `plugins-page.ts` keep their methods.
- The first paint of a new browser has the defaults for a moment, as it has nothing stored.
- Not verified on devices: the rule for phones with a foldable, with the browser's "desktop site" and with display zoom.
