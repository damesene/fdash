# Settings

Design: `docs/progress/settings-plan.md`; values and devices: ADR-0053; how they are stored: [Stored state](stored-state.md).

**Data in web-core** (`settings/`). `USER_SETTING_FIELDS` is the one table of the settings that are a choice or a switch;
their values are declared in contracts. `settings/view/` says where each stands and what it is called, without React:

- `setting-category.ts`: the categories with their sections, in order. A new category is one entry.
- `setting-rows.ts`: the rows of the app and of the modules (`AppSettingRow`: how a value is read, changed and put back, and
  when the setting applies). A module declares its settings with a category and a section (`CoreModule.settings`).
- `plugin-setting-rows.ts`: a plugin's fields as the same kind of rows, made from its form schema.
- `keymap-in.ts`, `viewer-rows.ts`: the settings that differ by entry, a command's keys and an extension's viewer.
- `setting-standing.ts`: how a value stands in the set that is shown: changed or not, and what the other set has.
- `settings-search.ts`: the search over names, explanations, choices, sections, plugins, commands and keys.

**The window** (`apps/web/src/ui/settings/`, ui-kit `SettingsFrame`). A list of categories with the search, one page, and a
strip whose height only a long problem changes. The window's size comes from the screen, never from its content. Under 600 px of its own width the list and the
page take turns, and the system's Back goes one step. `settings-window.tsx` holds what is shown; each page is a file.

- **Everywhere | Phone** (`scope.ts`): which set the window shows and changes. It starts with the set of this kind of device and is
  offered on pages with settings only; on a plugin's page it belongs to the heading "Settings". Secrets have no such choice.
  `rowDifference` gives a row its mark, its note about the other set and its reset; pages that are one setting as a whole
  (action bar, shortcuts) have the same at the top (`page-reset.tsx`).
- **Saving** (`use-settings-saver.ts`): every change is sent at once, one after the other, and shown before the core answers. Texts and
  numbers are sent on Enter and on leaving the field. A failure stands at its row with "Try again", or in the strip where a page has no rows
  (`page-saves.ts`), with what was typed. The strip says "Saved" only when nothing is left unsaved: each problem has its place
  (`SettingPlace`: category, plugin, set), its category has a dot, and from any other page the strip leads there.
  A change of several things (`SettingParts`: a shortcut taken from another command) stays told, and is sent again, only for those not changed since.
  Changes that depend on the one before (moves in the action bar) go through web-core `editsInTurn`: each is made once, in order.
- **Plugins** (`plugins-page.tsx`, `plugin-entry.tsx`, `plugin-page.tsx`): one `EntryRow` of fixed height for each plugin, a page for one
  plugin with its facts, keys and settings (`use-plugin-values.ts`), and the restart in the strip.
- **Shortcuts** (`shortcuts-page.tsx`, state in `features/settings/use-shortcut-editor.ts`), **action bar** (`action-bar-page.tsx`: two
  `SortableList`s, the marker from `moreStartsAt`, plugin commands to add) and **file types** (`file-types-page.tsx`: the viewers chosen for good,
  then what the plugins declare).

A tap on a row's texts and one on its switch are two targets beside each other. On a phone the page scrolls between the title and
the strip, and the window follows the on-screen keyboard. Recording a shortcut needs a keyboard; showing and resetting one does not.
