# ADR-0038: Tab kinds, a frame layer and detachable windows

- **Status:** Accepted (the owner's go of 2026-12-24), with the amendment of 2026-12-25; the amendment of 2026-12-26 is `Proposed`
- **Date:** 2026-12-22

## Context

Today a tab is always a folder, and a viewer is an overlay that loads its plugin page each time it
opens. The owner decided (2026-12-22, brief section 16 backlog, first after v0.9.0):

- viewers become tabs: several open at once, switched like tabs, F3 or Escape back to the tab they
  came from, restored with the workspace, never saved into tab sets;
- tabs get kinds, so further kinds (a plugin page is a candidate) are one registration;
- a closed viewer's page is kept ready for a time the user sets (device setting, seconds; off
  releases at once);
- later, any tab content (a viewer, a plugin page, another kind) can be detached into its own
  window, above all on the desktop, to move it to another monitor.

Only the first three are built in the next step. The last one is not built, but the design must
not need rework when it comes. Three technical facts shape it:

1. An iframe that is moved in the DOM (another parent, another window) reloads. Keeping a page
   alive therefore means never moving its iframe.
2. Another window is another JavaScript context (a browser window from `window.open`, an Electron
   `BrowserWindow`): nothing in memory is shared, so whatever crosses windows must be plain data.
3. A browser opens a window only in a user gesture, so after a reload a web build cannot reopen
   detached windows by itself; Electron can.

## Decision

### 1. Tab kinds

A tab is `{ id, kind, data, locked }` where `data` is plain JSON owned by its kind. Kinds are
registered in one web-core registry (`TAB_KINDS`), each declaring:

- `id` (`folder`, `viewer`, later `pluginPage`) and a versioned codec for `data` (stored in the
  workspace layout; ADR-0018 versioning, until v1 the AGENTS.md exception applies);
- `title(data)` and `icon(data)` for the tab strip and the All tabs menu;
- `content`: the content unit to render (see 3), by id, so web-core stays free of React;
- `parts`: which shell parts apply (`pathRow`, `bookmarks`, `statusLine`, `actionBar`,
  `fileDrop`), so the shell asks the active tab's kind instead of branching on kinds;
- `persist` (restored with the workspace), `inTabSets` (only `folder`), `detachable`;
- `keepAlive`: whether its content stays alive while the tab is inactive (viewers: yes, within the
  frame layer's limits).

Code reads a tab's folder only through `folderOf(tab)` (done 2026-12-23, m6-change-amplification
B4, enforced by `tab-kinds.test.ts`), so the move to kinds changes `folderOf`, not its callers.
Commands that only make sense for a folder say so with a when clause on `tab.kind` (ADR-0025),
not with checks in their code. `folder` is migrated first with no change in behaviour, then
`viewer` is added. A plugin page kind later uses a new frame slot `tab` next to `viewer` (the unused
`sidePanel` is removed).

### 2. Plain data and view state

Everything about a tab is in its `data`: for a viewer the plugin, the page, the file (a `VfsPath`)
and the view state; for a plugin page the plugin, the page and its state. A plugin page may report
its view state with a new frame call (`state.save`, JSON, small size limit, debounced by the SDK)
and receives it in `init`. So a reload, a restored workspace and another window all reopen it where
it was. A page that never saves state just starts fresh. Tokens (the M5-7 page token, capability
URLs) are never part of `data`; each new page gets its own.

### 3. Content units and one frame layer per window

A content unit is what fills a tab (the folder listing, a viewer's header and frame). Units with a
plugin frame do not render the iframe themselves. Each window has one frame layer: a fixed
container at the window's root that holds every live iframe of that window, positioned over the
slot of the tab that shows it (its rectangle tracked with a `ResizeObserver`). The frame keeper of
the window decides which frames live:

- the frame of the shown tab, visible;
- frames of inactive tabs whose kind keeps alive: hidden (`visibility: hidden`, `inert`,
  `aria-hidden`), at most a small number (least recently used goes first);
- the warm page of a closed viewer: hidden, its content cleared, released after the device
  setting's seconds (off releases at once), at most one per viewer page;
- the next file for a viewer page that is alive or warm is handed to it (`init` again), with no
  page load.
- the warm page is per viewer page, not per closed tab: closing five image viewers leaves one
  warm image viewer, the last closed. Opening a viewer takes the warm page; closing it makes it
  the warm page again. A second viewer of the same kind opened while the first is still open
  loads normally; no new warm page is prepared in the background (owner 2026-12-22). The rule holds per window,
  since a frame cannot cross windows: closing a detached window drops its pages, and the main
  window's warm pages are not affected.

Because iframes never move, keeping them alive costs nothing but memory, and the frame host
(`FrameHost`, frame protocol 2) is unchanged: one host per live frame.

### 4. Windows, for later

A `WindowHost` port in web-core opens a window for a tab and talks to it: the browser adapter
opens `window.open('/window.html#tab=<id>', name, 'popup,width=…,height=…')`, the window entry point, as a separate window (not a browser tab: the `popup` feature with a size; an installed PWA shows it as an app window), remembering its last size and place where the browser allows it (Chrome's window management permission can place it on a given screen), and uses a `BroadcastChannel`; an Electron
adapter uses a `BrowserWindow` and IPC. A detached window is not the whole fdash: it shows only the
content unit of one tab (for a viewer its header with the file name and the plugin page), with no
panels, tab strip, menus, action bar or jobs. It has its own small entry point (its own HTML and
bundle with the core client, the frame host and the tab kind's content unit, sharing code with
the app as libraries), so it opens fast and costs little memory, and its own frame layer and
keeper. Rules:

- the window that holds a tab is its only writer; moving a tab to another window sends its `data`,
  waits for the other window to report it shown, then removes it here (no tab lost or doubled);
- the new window loads the page again (fact 1) and restores the view state (2);
- closing a detached window closes it with its tab, as in browsers (owner 2026-12-22); "Attach
  back" in the tab menu (and a key) returns it to the main window;
- tear-off by drag, as in browsers (owner 2026-12-22): a tab dragged within a strip reorders;
  released outside the fdash window it becomes a new window at that point (in Electron with the
  live page). Later, like Chrome, the window may appear as soon as the tab leaves the strip and
  follow the pointer;
- attach by drag: a detached window has a small bar with its tab; dragging that bar over a tab
  strip of the main window shows the insertion marker, and dropping it there moves the tab back
  (in Electron with the live page) and closes the window;
- limits to check in the Electron spike: on Linux under Wayland an app can neither place its
  windows nor read the pointer outside them, so the new window goes where the system puts it and
  attaching relies on the menu and key; X11, Windows and macOS allow both. In the web build a
  release outside the window counts as a user gesture, so tear-off is expected to work in
  Chromium; attaching by drag across browser windows is less certain, the menu always works;
- after a reload, a web build returns detached tabs to the main window (fact 3); Electron reopens
  their windows;
- browsers cannot move a live page between windows (an iframe removed from one document and
  inserted into another is discarded and loaded again; Chrome's `moveBefore` keeps it only within
  one document), so the web adapter hands over data and the page reloads with its view state;
  Electron can move a `WebContentsView` between `BrowserWindow`s without a reload, so its adapter
  must move live pages without a reload (owner 2026-12-22, a requirement of the Electron step), detaching is instant there, and a page can stay warm across windows (one
  keeper for all windows of the desktop app);
- detaching is offered by the tab kind's `detachable` and by the input policy (not on coarse
  input), decided in web-core like every layout and input choice.

### 4a. Plugin pages as tabs (owner 2026-12-22)

A plugin page may ask to open as a tab (a manifest choice per page, e.g. `presentation: "tab"`);
viewers and short dialogs stay as they are. Such a page opens as a new tab in the inactive panel,
so the files it works on stay visible in the active one (on a phone, a tab like any other).
Starting it from a command hands it the selected (marked) files at once, on every input; on the
desktop, dropping files from a panel onto the page adds more: the frame layer knows where the
page is, shows the drop outline, and sends the page a message with the dropped files, offered
only to pages declaring a capability (e.g. `frame.drop`). Dropping is the user's grant: the page
gets access to exactly those files. Shelve (a plugin that sorts files) is the first page built on
this, after the viewer tabs, so it is never built as an overlay first.

### 5. Keeping it clean (owner 2026-12-22)

Each concern lives in one place, and checks keep it there, each proven to fail on a violation
(`tooling/architecture`, like the layout and styling checks):

- **Tab kinds:** only the registry and each kind's own folder know a kind's id; no code compares
  `tab.kind` with a literal outside them (an architecture test scans for it). A new kind is a new
  folder plus one registry line, removable like a feature module (`check:module-removal`).
- **Frames:** only the frame layer renders `<iframe>` (an ESLint rule in apps/web, the ui-kit
  `ViewerFrame` folded into it); content units ask the keeper for a frame by id.
- **Keeper policy:** pure web-core code with unit and property tests (limits, least recently used,
  warm timers, one warm page per viewer page per window), injected clock, no DOM.
- **Windows:** `WindowHost` is a web-core port; `window.open`, `BroadcastChannel` and Electron IPC
  appear only in its adapters (`src/infrastructure/` and the Electron shell), enforced by the
  existing browser-I/O rule; an in-memory fake drives the hand-over tests.
- **Tab data:** each kind's data codec is a versioned schema with a round-trip test; the window
  hand-over and the workspace store use the same codec.
- **Shell parts:** the shell reads the active kind's `parts`; no component branches on kinds
  (extending `layout-selection.test.ts`).

## Alternatives considered

- **Tabs as a folder with an optional viewer field:** less code now, but every further kind adds
  fields and branches; the owner expects more kinds.
- **Each tab renders its own iframe:** simplest, but switching tabs or moving them would reload
  pages, and a warm page would need its own special place anyway.
- **Moving the iframe element between containers to keep it:** browsers reload it, so it does not
  work.
- **A shared state store across windows (main window as the single store, others as views):**
  every interaction in a detached window would round-trip to the main window, and closing the main
  window would break the others. A window owning its tabs and handing them over as data is simpler
  and survives either window closing.
- **Detached windows as pure Electron features:** the browser build can open windows too, and the
  same port serves both.

## Consequences

- The workspace layout format changes (tab kind and data); until v1 the format is bumped and old
  data moved aside (AGENTS.md exception).
- The shell asks the active tab's kind for its parts; the existing folder-only parts get when
  clauses or part flags in one place.
- The frame layer is a new piece of the apps/web shell with a pure web-core keeper policy (limits,
  least recently used, warm timer), unit-tested without a browser.
- The frame protocol gains `state.save` and `init.state`, and later the slot `tab`; plugin pages
  that ignore them keep working.
- Memory: each live page costs from a few to tens of MB; the keeper's limits and the device
  setting bound it.
- Detached windows need no change to the core or the server: they are another client of the same
  `CoreClient`.
- Order of work after v0.9.0: tab kind registry with `folder` (no behaviour change), frame layer
  and keeper, `viewer` kind with view state and the warm page setting, then the plugin page kind
  with file hand-over and drops (Shelve its first user), then `WindowHost` and detaching.

## Amendment 2026-12-25: what reading the code changed

The plan of the work is `docs/progress/viewer-tabs-plan.md`. Where this amendment and the text above differ, the
amendment holds.

1. **The warm page is a fresh page.** A page takes one `init` (the SDK ignores a second one), fdash cannot clear a page,
   and a page reads settings and language only when it starts. So nothing is handed to a used page. When the last viewer
   tab of a viewer page closes, the keeper loads that page again, hidden; it says `ready` and waits for its first `init`,
   which the next opened file gives it. No plugin has to support this, and nothing of the last file is left in it. While
   a viewer of the page is still open, no warm page is prepared, as the owner decided.
2. **`FrameHost` gets its file when it starts the page**, not when it is made.
3. **The rectangle of a frame** is not tracked by a `ResizeObserver` alone, which does not see a box that only moves. The
   slot reports it again when the window or the layout changes. On the phone a frame is hidden while the pager moves.
   Frames take no pointer events while something is dragged or a menu is open.
4. **When clauses do not name kinds.** Context keys are plain names, and commands that list kinds are what the registry
   avoids. The key is `hasListing`: the active tab lists entries. It is true when the tab has a folder's data, and is no
   flag in `parts`, which could then disagree with the data. The other `parts` come with the first kind that needs them.
   `bookmarks` is not a part: it is a feature module at the end of the path row.
5. **A kind also says** which folder a tab belongs to, which archives it needs open and which keys mean something else
   while its tab is active.
6. **Stored data may be less than the live data**: the folder kind's codec leaves out history and selection, as before.
7. **The fields of a tab** are named `kindId` and `kindData`, not `kind` and `data`. The names are used for nothing else, so
   a check finds every read outside `tab-kinds/`. The stored form keeps `kind` and `data`.
8. **To belong to a folder is not to list it.** `folderOf(tab)` answers the first: the address, a new tab and "copy path"
   use it. Everything that acts on a folder the user sees asks `listedFolder(tab)`, which is empty for a viewer.
9. **Order of work.** The viewer over the whole window stops being a modal dialog before the frame layer comes, since a
   modal dialog makes everything outside it unreachable. The view state comes after the viewer kind.
10. **Live moves between Electron windows are open.** The spike moved a `WebContentsView`, but plugin pages in the app are
    iframes, which cannot become views without a reload, and a view lies above everything the window's page draws.
    Detaching is first built with a reload and the restored view state. A spike on Windows and the owner decide about
    live moves after that; the owner's requirement of a move without a reload stands until then.
11. **There is no warm page.** Measured with a prototype, it shows a pdf or an image 5 to 6 ms earlier and a text 6 to 8 ms
    later (step 7 of the plan has the numbers), which is not worth the setting and the states it adds. Point 1 and what
    section 3 says of warm pages stay as the design, should slow devices show a need. The owner had asked for the setting
    (2026-12-22), so they are told of the numbers.
12. **A viewer opens in the inactive panel** (owner decision 2026-12-25), as a plugin's page does, and in the single layout
    behind the tab it came from. When it goes, its panel shows the tab it covered. One function decides the place for
    both (`openBeside`).
13. **A viewer has one form in the app's window: its panel** (owner decision 2026-12-25). There is no form over the whole
    window; a window of its own is for more room. Its header has no X, as its tab has one.

## Amendment 2026-12-26 (Proposed): the tab of a plugin in a window of its own

The owner decided (2026-12-26) that a plugin stays in one panel and that whoever wants more room opens it in a window.
Closing that window closes the tab; "Attach back" is the way back. This holds for both forms of a plugin's tab: a described
screen (ADR-0050) and a page in a frame.

1. **A running screen moves, it is not opened again.** The core knows a session by its id and its user, not by its window. So
   the window that has the tab lets the plugin answer everything, stops, and hands over the id of the session, the number
   of its last message, and what only the user interface knows: texts that were refused or are no numbers, cursors, scroll
   places, folded sections, notices. The other window goes on with the same session and asks for the whole drawing
   (`repeat`). Neither the HTTP API nor the plugin API changes, and a plugin notices nothing.
2. **Only a settled screen moves.** A plugin that has not answered within 10 s, or a lost connection, keeps the tab where it
   is, and the user is told. So does an open form, preview or question, which would be cut off. So no text is ever in two places or on its way between them.
3. **A frame's page** is loaded again with its saved state, as a viewer is. One that saved none gets its files again.
4. **A job belongs to the window that started it.** The tasks a tab started, and the jobs of their plans, move with it. Their
   questions, previews, progress, reports and errors show in that window alone. The app's window lists the jobs as before,
   can answer when asked to, and takes over when the window is gone.
5. **The window gets those parts of the shell that answer a plugin**, the same components with the same rules (ADR-0045):
   its dialogs, the questions of its jobs, the jobs bar with cards and list, the folder picker, the line for messages. No
   panels, tabs, menus or settings. A plugin that asks for those (`openPath`, a command that opens a page, `showFile`,
   `openSettings`) is refused with `UNSUPPORTED`, and the user is told to attach the tab back. Viewers get the same window.
6. **Everything else is as for viewers.** The app's window owns the tab. When it is closed or loaded again, its windows close
   and the tabs are back, opened with their saved state. Jobs go on whatever window closes.

Rejected:

- **Opening the screen again with what it saved:** loses the step of a screen that saves none, refused texts and cursors.
- **The app's window keeps the session and the other one mirrors it:** every key would go through a window that may be hidden
  and throttled, and closing it would take the work along.
- **Moving texts that are still on their way:** two windows would have to agree on what the plugin has heard.
- **Previews and questions in the app's window:** it may be hidden or on another monitor, and ADR-0045 lets a preview open
  only where the user is.
- **Jobs by their plugin instead of by who started them:** two tabs of one plugin in two windows would both ask.
- **The whole shell, or a third layout, in the window:** a second place for every rule of the shell.

**Proposed wording for the brief, section 8.7** (for the owner to approve; the brief is unchanged). In "Viewers are tabs", in place of "A viewer's tab
can move to a window of its own and back.":

> The tab of a viewer or of a plugin, a described screen as well as a web page, can move to a window of its own and back. What the user was doing goes
> along, and the dialogs, questions and progress of the plugin's work show in that window. Closing the window closes the tab.
