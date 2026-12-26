# Described screens

Part of the [architecture overview](../architecture.md). A plugin may describe a screen as data, and fdash draws it
(ADR-0050). Web pages stay for what the elements cannot say ([Plugin pages](plugin-pages.md)). How to write
one is in [Writing fdash plugins](../plugins.md#described-screens); why it is written so, in
[the notations compared](described-screens-notation.md).

## The layers

| Layer        | What it does                                                                      | Where                                                                                                         |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Definition   | Elements, messages, updates, limits as zod schemas                                | `packages/contracts/src/screens/`                                                                             |
| Writing      | Runs the author's function, compares two drawings, sends what changed             | `packages/plugin-sdk/src/screen/`; the same in Rust as a trial in `spikes/described-screens-rust`             |
| Passing on   | Sessions, access, sizes; it looks into no element                                 | `rust/crates/application/src/screens/`, `use_cases/plugin_screens.rs`, `adapters/src/plugins/screen_calls.rs` |
| Interpreting | Keeps the screen as the user has it, decides what keys, clicks and the width mean | `packages/web-core/src/screens/`                                                                              |
| Drawing      | Turns the elements into controls                                                  | `apps/web/src/ui/screens/`, with the controls of `packages/ui-kit`                                            |

**A drawing in another framework replaces only the last row.** The one before it has no React, no DOM and no clock of its own. In
another language it has to be written again, and the shared cases below say whether it is right.

## How a session goes

1. A tab of the kind `page` holds a screen (manifest `contributes.screens`). When it is seen first, `ScreenClient` makes a session
   id and asks `POST /plugins/:id/screens/:screenId`. The core starts the plugin's process if needed and calls the
   function `screens.run` of the plugin, which goes on as long as the screen is open.
2. The plugin asks for messages with `screen.next` and answers with `screen.update`. The core hands an update on as the event
   `screen.changed` with the session id to the windows of the same user; only the one that opened the session takes it.
3. The user interface sends what happened with `POST ../messages`, numbered from 1 without a gap. `DELETE ../:screenId?session=`
   ends the session. One that nobody was heard of for 120 seconds is closed too; the user interface says every 45 seconds that it
   is there.
4. Closing the tab ends it. A tab behind another one goes on.

Limits are in `SCREEN_LIMITS`: a description comes from plugin code, which may be broken. The core checks only the bytes; the
user interface checks each update against the schema and ends the screen with the reason when it is wrong.

### After a crash

The last drawing stays, and nothing reaches the plugin. The screen is opened again with what it saved (`saveState`, kept with the
tab, at most 16 KiB). The core refuses to open a plugin that just crashed with `details: { reason: "restarting", retryAfterMs }`. After
four attempts in a row the user is asked: again, or without the saved state, which may be what is wrong.

### Settings of the plugin

`settings` in the code of a screen answers the values for the kind of device the screen was opened on (ADR-0053): the core remembers it with the
session. A change, in whatever window, reaches the screen as the message `settings`, which `ScreenClient` makes from the event
`plugin.settings.changed`. When a foldable becomes a phone or back, an open screen keeps the values of before until it is opened again.
`openSettings` shows the plugin's own page of the settings.

## Elements and updates

A screen is a **flat list of elements**. One that holds others names them by id, and `root` holds all. An update carries the elements
that changed, whole, the ids that went, and rows. Nothing says how something looks: the plugin gives a tone, a main button, a wide
column; colours, sizes and distances are fdash's.

An element fdash does not know is drawn as nothing, so a new one does not break an older drawing; a plugin that needs it asks for the
version of the plugin API that has it.

**Rows of tables** are not in the element, which has only `rowCount`. The user interface asks for a window (`rows`, at most 400) around what is
visible, and the plugin sends the rows that changed in it. So a table with 10,000 rows costs what 400 cost.

**What a plugin wants of fdash** comes with an update as `calls` (start a task, choose files, show a file, save the state, close), and its answer is the
message `answer`. What server code has anyway (`kv`, `settings`, `fetch`) it calls itself.

## Rules every user interface keeps

These are in the shared cases. Reading them is the quickest way to begin another drawing.

- **The user owns what they typed** until the plugin has answered it. One change of a field is on the way at a time; meanwhile the newest
  is kept back, and it goes out before a press does. An answer with `refused` leaves the text and shows the error.
- **What was typed belongs to the record it was typed for, and no field refuses a letter.** The author gives details a `key`, which the SDK puts into the ids of
  their parts, so fields of another record are other elements. The user interface sends what it holds back before it tells of a cursor, a selection or
  a press. What is typed into the details while such a step has no answer waits as an edit, with all that the user does after it, and is done to
  the same field of the record that the answer shows. The whole rule, with who tells what is lost and what happens when a session, a tab or the
  page ends, is [Who owns a typed text](described-screens-notation.md#who-owns-a-typed-text). `tooling/screen-preview/src/typed-for-one-record.test.ts` checks it with
  random steps, and `typing-on-a-slow-line.test.ts` beside it at the speed of people over a line of up to a second.
- **A dialog closes at once** when the user says so, whatever the plugin does (`dialogs.ts`), stays closed while its `onClose` is at work (`busy`), names its plugin, and gets no focus on its main button when no
  press led to it (`view.unasked`).
- **Each element stands in one place.** A description with an element in itself, or in two places, ends the screen (`structure.ts`), and so does an
  error while drawing (`ScreenBoundary`). The rest of fdash goes on, and so it does after the page is loaded again.
- **Lengths are checked before sending.** A text that is too long stays in its field with the reason. When the core refuses a message all the same, only
  that one is given up, and what was typed is told as lost; only `NOT_FOUND` means that the session is gone.
- **An update has a limit** (`SCREEN_LIMITS.updateBytes`). The SDK measures before it sends (`told-screen.ts`): a drawing that is too large leaves the one
  before with the reason above it, a call that is too large fails in its handler, and the log says how much it was. The core ends the screen of a plugin
  made without the SDK that sends more (`details.tooMany`), logs it, and the user reads why the screen was opened again.
- **Whoever lost something asks for all of it** (`repeat`), after each reconnect too. The SDK sends every call without an answer again with it, and the user
  interface passes over numbers of calls it knows.
- **`seen` and `n`.** What the user does names the version of the drawing they saw. The plugin drops what was meant for another element,
  and says so.
- **An update never moves** the cursor, the scroll position or the focus. The cursor of a table follows the key of its row. `table.cursor` counts
  only when it becomes another one. When its row goes and another one comes under the cursor, the plugin hears of that one.
- **One main button at a time**: that of the open dialog, else of the details, else of the footer, else of the rest (`arranged`). Others with
  `style: "primary"` are drawn as usual ones.
- **Bars and grids come from the order**: buttons that follow each other are a bar, fields that follow each other a grid (`blocksOf`).
- **What keys do** is `tableStep`, `shortcutOf`, `numberedCards` and `buttonOfEnter`; clicks are `rowClick`: where rows are selected as in a file list
  a plain click selects its row and nothing else, whatever the device setting "Mouse selection" says, and a tap leaves what was ticked. A drawing asks and does what the answer says. In a table `TableHands` does it: where a range begins, which cell is edited, paste and
  fill. An edited cell stays with its row, by the row's key.
- **Escape** goes to the innermost: an open editor, a selection of rows, the dialog, then the details that cover the list. The details take
  the focus when they cover the list and give it back.
- **The width that decides is the tab's**, not the window's, in rem, and only `room.ts` decides by it: from 64 the details stand beside the
  list, below 34 columns go to a second line and quiet texts of a footer are left out. `tableRoom` (`table-room.ts`) gives each column a least width by
  its kind and says which go when these do not fit, in any width: those marked `hide`, those marked `below`, then the others, of each the last one
  first; the first column stays. A drawing takes what is missing from the `fit` columns before that. `decisions/columns.json` has the cases. An author never writes a condition on the width.
- **Pictures** are names: a file in the plugin's `assets/`, or a `data:` URL that a task stored in `kv`. They are never recoloured; `dark` names another
  file for the dark theme. The room for one is kept while it loads.

A heading that stays at the top while its group scrolls is a **nicety of a user interface**, not a promise: GPUI's list cannot do it. In the same way a
heading is as high as the other rows, because lists with one height for all are the fast ones.

## Shared cases

| Folder in `packages/contracts/screens/` | What it proves                                                                                                                           | Run by                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `sessions/`                             | An SDK: the sample screens (`plugin-sdk/src/screen/samples/`) answer these messages with exactly these updates                           | `samples.test.ts`; most of them also the trial in Rust |
| `user-interface/`                       | An interpreter: after these updates and this input it says these messages and shows these values, cursors and buttons                    | `tooling/architecture/src/screen-vectors.test.ts`      |
| `decisions/`                            | Questions with one answer: keys in a table, clicks, shortcuts, what is pasted, which buttons fit, where the border to the details stands | The same                                               |

`sessions/` are also ready screens to draw: every update in them is a real one. After a change on purpose `vitest -u` writes them
again; read the difference, as it is what plugins will see.

## The drawing in the web app

- `features/screens/` connects: `OpenScreens` keeps a `ScreenClient` for each tab, `tab-screen-host.ts` does what a plugin asks for.
- `ui/screens/screen-drawing.tsx` draws the blocks, one file for each kind of part. A component gets the element and calls
  `session()`; it holds no state of the screen. `use-table-hands.ts` is all that ties a table to web-core.
- Bars and grids get their React keys from `BlockKeys`, so a field that appears does not take the focus from the one after it.
- `ui-kit` got `RecordTable`, `CardList`, `DetailsPane`, `Notice`, `OverflowBar`, `Picture`, which know nothing of plugins.

`tooling/sample-screens` is a plugin with these screens and a larger one, "Library", which has every element; "Backup" ends in a plan and a job. Use it to look at a change.

## What a drawing in GPUI has to do

Compared with the element list of the prototype (branch `proto/gpui-desktop`, `docs/progress/gpui-elements.md`): all elements exist there or are moderate work.

1. Port `packages/web-core/src/screens/` (about 2,300 lines) and pass `user-interface/` and `decisions/`.
2. Give each control the id of its element and each row its key.
3. Write a value into an input only when `ScreenSession` says so, or the input loses its undo history.
4. Take text widths for `fitting` from the framework; which buttons go is decided there.

## Measurements

2026-12-26, a debug build of the core with the sample plugin, headless Chromium at 2400x900, median and longest of ten:

| What                                                | Median | Longest |
| --------------------------------------------------- | ------ | ------- |
| "Greeting" opened to its first content              | 58 ms  | 67 ms   |
| "Library" with 10,000 rows opened to its first rows | 85 ms  | 91 ms   |
| Cursor down to the details of the next row          | 32 ms  | 45 ms   |
| A cell edited to the count that the plugin changes  | 33 ms  | 40 ms   |
| Ctrl+End to the last of 10,000 rows                 | 43 ms  | 49 ms   |
| A letter in the filter to the rows left of 10,000   | 49 ms  | 54 ms   |

The SDK alone, with 100,000 rows sorted by a column (Node on the same machine): the first sort 426 ms, then 27 to 42 ms for a move of the cursor and 22 to 26 ms for
an edited cell, as `SortedRows` keeps the order and puts back only the rows whose value changed. Sorting anew took about 450 ms each time.

With other builds running on the machine the same took up to twice as long. The plugin's process was running already.

## Not there, on purpose

- **Possible later**, each a new optional field or element: tabs, several values in one select, dates, a tree that loads its branches, rows
  moved by dragging, a chart, a question asked inside a handler (`await confirm(...)`), groups of the operations in a plan's preview
  (`plan.groups`), files besides folders in `chooseFiles` (fdash has only a chooser of folders).
- **Not planned**: colours, sizes, HTML, positions, a condition on the width or the device. What needs them is a page.
- Two user interfaces with one session at the same time. Each window opens its own; when a tab moves to another window, its session goes there
  ([detached windows](detached-windows.md)).
