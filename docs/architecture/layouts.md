# Layouts (M4)

Part of the [architecture overview](../architecture.md).

The shell measures its own width (`useLayout`) and `decideLayout` picks the dual or the single
layout; both render the same `WorkspaceState`, so tabs, cursor and selection survive a switch.
The single layout shows one tab strip for both panels and pages through tabs with a CSS scroll-snap
pager that renders only the shown tab and its neighbours (neighbours inert and hidden from
assistive technology). Finger gestures go through the `web-core` tracker (direction lock, edge
exclusion, long-press, pull to refresh); taps are clicks with pointer type `touch`. A finger's drag
(dnd-kit, owner decision 2026-12-21) stays in the shown list: its folder rows and the strip's tabs
are drop targets, a tab held `SPRING_LOAD_MS` opens, the list scrolls near its edges, and the drop
asks "Copy here" or "Move here" in a menu at the drop point unless the setting "Drop on
touch" (`touchDrop`) says always; paging is off while items are dragged. The page itself never
scrolls: only lists, tab strips, dialogs and the jobs panel do (`docs/testing.md`).

**Places drawer** (owner decision 2026-12-22). On the single layout the places view ("Bookmarks":
roots, bookmarks, saved tab sets) is no page of the pager but a drawer (ui-kit `Drawer`) that
slides in from the left over everything below the header: the path row, the pages, the jobs row,
the status line and the action bar (`ShellFrame`'s `below` wraps them in `PlacesDrawer`). It is
`--fd-drawer-width` wide; the shown tab shows beside it under a scrim (`--fd-drawer-scrim`) and is
inert while it is open, so only the drawer and the header with the tabs can be reached. A swipe to
the right on the first tab pulls it in (from any tab with the `edge-swipe` module), as do
`places.show` (Alt+B) and "Manage bookmarks…"; it follows the finger and snaps open or closed with
the pager's thresholds and glide (web-core `drawer-swipe.ts`). A swipe to the left on it, a press
on the scrim or the header, Back (`useBackEntry`), Escape, choosing a root, bookmark or tab set
and tapping a tab close it; the tab under it keeps its scroll position and cursor because it never
moved. Whether it is open the shell keeps as the layout surface `places` (`useLayoutSurface`, `LayoutProps.surface`, so a command can open it); the
finger's moves go through a small store (`drawer-finger.ts`) only the drawer subscribes to, so the
pages are not drawn again on every move. The drawer is a non-modal Radix dialog named "Bookmarks"
that takes focus and gives it back; what it covers is `inert` instead of the whole page being
modal, because the header stays usable.

**One selection point.** `AppShell` draws what every layout shares (wired by `useShell` in
`features/shell/use-shell.ts`: workspace store, core data, command registry and runner, dialogs,
menus, the drag layer, job questions; the command context is `useShellContext`, with its job part
in `job-context.ts`, the views it opens as one `ShellViews` group and the core's commands in
`core-commands.ts`) and is the only component that knows which layout is shown: it renders the composition `LAYOUTS`
(`apps/web/src/ui/layouts/layouts.ts`) maps the layout to. Each composition is a complete screen
with its own header, file panels and bottom bar, built from ui-kit primitives:

```
apps/web/src/ui/
  app-shell.tsx              draws useShell's state; LAYOUTS[layout] is the only layout branch
  layouts/
    layouts.ts               the selection point: layout id -> composition
    layout-props.ts          LayoutProps: header, workspace, bar, status and jobs models, the
                             frame's slots, the generic `surface` (a layout's own drawers)
    shell-frame.tsx          ShellFrame: the drag layer around header, panels and bar; `below`
                             wraps what lies under the header (the phone's places drawer)
    app-icon.ts              the app icon the headers show (the generated favicon)
    jobs-bar-slot.tsx        JobsBarSlot: the jobs row (ui-kit JobsBar) while jobs are pending
    jobs-list-panel.tsx      JobsListPanel: the jobs CornerPanel with JobsDrawer and "Clear
                             finished", rising from the anchor each layout passes
    status-line-slot.tsx     PanelStatusLine (ui-kit StatusLine with a panel's count),
                             statusLineMessages, JobsLineButton (ui-kit JobsButton)
    dual/                    DualLayout = DesktopHeader (the app menu and both PanelTabs in the
                             panels' columns, split-columns.ts) + two Panels (the frame around the content of the tab)
                             with a Splitter (use-split.ts: the ratio per device) + JobsCorner (the jobs row across both panels
                             over the two status lines, the JobsListPanel rising from their
                             top with the pin, JobCards) + FunctionKeys; the status lines sit in
                             STATUS_COLUMNS (split-columns.ts: All jobs in a fourth column, the
                             message band an absolute child over columns one to three)
    single/                  SingleLayout = PhoneHeader (the app menu and PhoneTabs, one row) +
                             SingleWorkspace (the path row and Pager, filled by the tab's kind) + JobsPanel
                             (the jobs row and the status line with the Jobs button, the
                             JobsListPanel rising from their top, Back closes it) + PhoneActionBar,
                             all below the header inside PlacesDrawer (places-drawer.tsx, the
                             finger's store in drawer-finger.ts)
                             (action-bar-buttons.ts: actionBarItems with icons)
```

What a tab draws is its kind's (ADR-0038): `apps/web/src/tab-kinds/tab-contents.ts` lists a `TabContent` per kind
(`Panel` for the dual layout, `PathRow`, `Page` and `Neighbour` for the single one), under the ids of web-core's
`TAB_KINDS` (`tab-contents.test.ts`). The layouts keep the frame: the panel and its outline, the module's footer, the
pager, the strip. `folder/` draws the path bar and the file list, `viewer/` the
header and the place of a plugin's page. A content may also have a `Window` form over everything (drawn by `AppShell`) and says with
`actionBar` whether the phone's action bar, which acts on files, stays under it.

What a bar or menu offers is data from web-core (`functionKeyItems`, `actionBarItems`,
`menuEntries`), and clicks run commands by id. The header holds no commands of its own (owner
decision 2026-12-21): its logo opens the app menu, the web-core command menu `app`
(`APP_MENU_COMMAND_IDS`: Upload, Settings, About), so a new app-wide action is one entry there. A new layout is a new folder under `layouts/` and one
entry in `LAYOUTS`. Layout-dependent behaviour (tab walking, transfer targets, back ending
selection) is decided in web-core from the layout in the command context, not in components.
Input type is decided once (web-core `decideInput`, typed `InputMode`; `DEFAULT_INPUT` where a
context names none) and changes styles through `fine:`/`coarse:` tokens; where it changes the
element (`Modal`, `Menu`) or a number (the virtualised list's row height) the choice sits in one
ui-kit primitive, where it changes behaviour in one web-core function (`renameUi`,
`needsTouchLayout`). apps/web shows every modal view as `Modal` (a sheet on coarse input, a dialog on
fine), never `Dialog` or `Sheet` directly (owner decision 2026-12-23).
Menus are popups at the pointer or their anchor on fine input (never centred dialogs) and sheets
on coarse input; their items are web-core data (`menuEntries`, ESLint bans literal `Menu` items in
apps/web, `menu-items.test.ts`). An anchored popup stays sideways inside the region its anchor
belongs to when it fits (owner decision 2026-12-22): the dual layout's panels and their header
columns carry ui-kit `MENU_BOUNDARY_MARK`, and `Menu` (`menu-boundary.tsx`) gives Radix a collision
boundary as wide as the marked region around its anchor (an element, or the element under a point)
and as tall as the window, so a menu in the left panel shifts left instead of reaching over the
right one, and leaves its panel only when it is wider than the panel.

**Header and native title bar** (owner decisions 2026-12-21, ADR-0028): the header
is one row. On a desktop it uses the panels' columns (`split-columns.ts`, the same grid as the
panels and the status lines): the app menu (ui-kit `AppMenuButton`: logo, "fdash", chevron) and
the left panel's tabs above the left panel, and the right panel's tabs above the right one, from its
left edge (owner decision 2026-12-24). Under the overlay `--fd-titlebar-end` keeps a square before
the OS buttons free, so the window can be dragged also when both strips are full. On a
phone it holds the app menu (logo and chevron) and the one tab strip. The header is ui-kit
`TitleBar`, which is the window's title bar when the installed PWA runs with the Window Controls
Overlay (`display_override` in the manifest; Electron later with `titleBarStyle: "hidden"` and
`titleBarOverlay`): its height and insets come from `--fd-header-height` and
`--fd-titlebar-start|end|top` in `theme.css` (`env(titlebar-area-*)`, zero without the overlay).
Under the overlay the header is one line (`--fd-header-line-width`) taller than the title bar area
(`HEADER_HEIGHT` in `window-region.ts`, shared with the header of a viewer in a window of its own, which is
the title bar there, with the same free sides, `TITLE_BAR_INSETS`, drag region and colour), because the OS paints the
box of its buttons over the whole area and would cover the header's bottom line;
it is a drag region and every ui-kit control in it is not (`window-region.ts`). The OS window
buttons are never drawn in HTML. The header sits inside the drag layer, so its tabs are drop
targets.

**Tabs** (owner decisions 2026-12-21): ui-kit `TabStrip` draws each tab as `StripTab`. With a
mouse they are browser tabs: rounded top corners, the active tab of each panel in its path row's
colour (`--fd-tab-active-bg`) with a border without a bottom edge, joining the path row below
across the header's bottom line (an inset shadow, `--fd-header-line`, which the tab covers); in the
active panel (`panelActive`) it is accent-tinted (`--fd-tab-current-bg`) with an accent line on top
(`--fd-tab-accent-line`, an inset shadow). Inactive tabs are muted, with thin separators between
inactive neighbours; tabs are `--fd-tab-min-width` to `--fd-tab-max-width` wide. With a finger
they look the same (owner decision 2026-12-22, the pills are gone) in a finger-high strip. No folder icon: the roots tab shows its
drive, a locked tab a lock after its name. A close button named "Close <title>" runs `tab.close`
on its tab: at the active tab's end and, with a mouse, on a hovered tab; none where web-core
`canCloseTab` says no (locked, a panel's last tab). The close button is an `EmbeddedButton` after
the tab in the tab's frame (the element drawing the browser tab, the button's host); every closable tab keeps its
footprint, and every tab keeps room for its bold name, so switching tabs moves nothing. What a tab shows comes from web-core
`tabTitles` (`navigation/tab-titles.ts`, over `crumbsOf`): the folder's name, or for tabs of the
same name in one strip the path's start and end with the folders between left out
(`/media/…/audio`, more folders before the name until they differ), named by the whole path;
`apps/web/src/ui/strip-tabs.ts` turns a strip's tabs into `TabStripTab`s for both layouts. The tab list is the strip's scroll area itself, holding the tabs and the New tab button, so it never reaches past the window. The
strip elides the middle part first (cut at its start), never the start or the name.

**A tab's width** (owner decision 2026-12-22): the tab's frame is a grid as wide as an invisible
bold copy of its text (`TabSizer`, within `--fd-tab-min-width` and `--fd-tab-max-width`); the tab
itself adds no width (`contain: inline-size`) and the close button, in the grid's second column,
takes its room from the label. So a lone tab keeps its width when a second tab opens and its X
appears, and showing the X on hover moves nothing. With a finger (`coarse:`) the copy also keeps
the button's footprint on every tab that may get one: only the shown tab has it there, and its
finger-sized target would otherwise reach over the middle of a short name.

**Moving tabs** (owner decision 2026-12-22): a tab is reordered or moved to the other panel by
dragging it, by keys (Move tab left Alt+Shift+Comma, right Alt+Shift+Period, to the other panel
Alt+Shift+M) and from the tab menu. One web-core function decides and announces every way:
`placeTab` (`commands/tab-place.ts`) asks `tabDropOutcome` what placing a tab at a `TabSlot` does
(move, copy, nothing, or refused for a full panel), dispatches the reducer's `moveTab` or `copyTab`
(`workspace/tab-move.ts`; the whole `TabState` moves, so any later kind of tab moves the same way)
and posts where it went through the context's `noteTabMove` (the status line, a live region). A folder that
needs a tab of its own (a locked tab, Back, the loaded address) gets it from `openFolderTab` beside it, which
posts there that the panel is full. The
commands (`commands/tab-move-commands.ts`) walk the active panel's tabs, or the single layout's one
strip across its separator. A drag: `useTabStripDrag` (`features/tab-drag/`) registers each strip
and turns a mouse press moved 6 px on a tab, or a finger's long-press then move, into a tab drag;
`TabDragLayer` (inside the drag layer) finds the strip whose drop region holds the pointer (by the
registered strips' boxes; ui-kit `stripDropBox`: the nearest element marked `STRIP_DROP_REGION_MARK`,
which is the desktop header's column above each panel, app menu included, and the
phone header's area after the app menu), reads its tabs' centres (ui-kit `stripGeometry`) and asks
web-core `tabSlotAt` for the slot: past the last tab is the end, before the first the start (across
the phone strip's separator its centre decides the panel). So a tab reaches the other panel anywhere
in that panel's header column, never over a file list. The strips draw `insertionMarker` as the
ui-kit `TabInsertionMarker` (`--fd-tab-insert`, `--fd-tab-insert-width`) and fade the dragged tab.
Ctrl copies (read on every pointer move and on Ctrl's own key events, so it switches live), Escape
cancels. A mouse drag of a tab or of files shows its cursor on the whole app through ui-kit
`useDragCursor`: `UiRoot` holds `data-drag-cursor` (`grabbing`, or `copy` while a drop would copy)
and its Tailwind utilities give every element under it that cursor until the drag ends. A tab drag
starts only on a tab and a file drag only on a list row, so dropping files on a tab works as before.

**A panel's last tab** (owner decision 2026-12-22) closes and moves out like any other: the panel
gets a new tab at once, on the home folder (`homeFolder` setting) or the roots overview while none
is set. The reducer's `closeTab` and `moveTab` take it as `replacement` (refusing a last tab
without one); web-core `lastTabReplacement` (`commands/tab-place.ts`) builds it for both the close
command and `placeTab`, so `canCloseTab` only refuses locked tabs. A locked last tab cannot be
closed but may be moved out, with the same replacement.

**More tabs than fit** (owner decision 2026-12-22): ui-kit `TabStrip` (`tab-strip-scroll.ts`)
scrolls the active tab into view, clear of the fades, whenever it or the tabs change; when the last
tab is the active one, to the strip's very end, so the New tab button shows too, and a strip that
stands there stays there when the All tabs button narrows it or a title grows, unless it was
scrolled away (owner decision 2026-12-24); fades an end
that hides tabs (`--fd-tab-fade-width`); turns a vertical wheel into sideways scrolling; shows
"All tabs" (`AllTabsButton`, a ui-kit `Menu` of web-core `allTabsEntries`) after the strip only
while it overflows; and while a tab or files are dragged scrolls near its ends with
`edgeScrollStep`, so a drop place off screen can be reached.

**Path row end and jobs bar** (owner decisions 2026-12-20, 2026-12-21 and 2026-12-22, brief 11.6, 11.7 item 13): every
path row (`TabPathBar` from `panel-parts.tsx`, so both layouts get it) ends with the core's Go
home button (`ui/go-home-button.tsx` `pathRowEndWithHome`, composed once in `AppShell`: it runs
`navigate.home` in its panel, Alt+G in the active one, and opens the roots overview while no home folder is set),
then what modules put there (`pathRowEnd`; the bookmarks module's button and hotlist, see [Features are modules](modules.md)). The jobs are
`LayoutProps.jobs` (`JobsModel`: open, pinned, the job shown in view, the jobs row, the jobs
button, the list sections, the cards), built by `jobsModel` from `useJobCorner`, and
`headingEnd`, what the feature modules put on the list's heading row (`Modules.jobsHeading`).
Every job is a tile (web-core `jobs/job-tiles.ts`: its kind, progress and the command ids of its
glyphs), the same for its chip and its row in the list. A job that ended well but skipped items or
warned (`jobs/job-outcome.ts`, from the job's `result`) is of the kind `partlyDone`: an amber fill
and edge, a warning mark and "3 skipped" on its chip, "Done, 3 skipped" in its row and in the
status line's message, and its first warnings as lines of the row. The jobs bar is web-core data
(`jobs/jobs-bar.ts`: `jobsBarItems`, a chip per job not finished, newest first, plus the jobs
that ended well a moment ago, which `jobs/job-linger.ts` keeps for `JOB_CHIP_LINGER_MS`;
`jobsBarAllItem`, the jobs button's counts); the list is `jobs/jobs-panel-list.ts`
(pending, then finished, each newest first). How each job command is drawn (its name, a lead
glyph's icon and tone, a text button's text) is one model, `JobActionContribution`: the core's in
web-core `jobs/job-actions.ts` (`CORE_JOB_ACTIONS`), a module's in its `jobActions`, looked up by
`jobAction`, `jobActionLook` and `jobActionTextKey`, which throw on a command without one (a test
covers every command a tile, a row or a card can show; never a raw id on screen). Both are
translated by `ui/jobs-bar-model.ts` (`jobTileItem`) and `ui/job-items.ts` (rows with a second detail line: the state, then what the
feature modules add, `Modules.jobDetails`: the `job-times` module's when the job ran, written short
by web-core `createDateFormat`, `listing/date-format.ts`, which the file list's dates use too: the
time alone today, else the day with it, owner decision 2026-12-21) and drawn by ui-kit
`JobTile`: `JobsBar` draws as many chips as fit at `--fd-job-chip-min` (measured in the
primitive), `JobsDrawer` the rows under "Pending" and "Finished" below its heading row ("Jobs", then
`headingEnd`: the `clear-finished` module's button), which stays put while only the rows scroll. `JobsBarSlot` draws the jobs row in
both layouts above the status lines (owner decision 2026-12-21): the dual layout across both
panels, the row and the two status lines together being the anchor of the jobs `CornerPanel`
(`JobsCorner`), so the panel rises from the row's top, or the status lines' while the row is
hidden, and never covers a status line; the single layout above its status line, the row and
that line being the anchor of the same panel (`JobsPanel`, owner decision 2026-12-21, replacing
the jobs sheet), so the Jobs button stays in view and closes it again. `JobsListPanel` draws the
panel for both. Chip buttons run `job.start`, a module's job action (the `retry` module's
`job.retry`; also in the jobs list rows and cards),
`job.answer`, `job.discard`, `job.cancel`, `job.remove` and `job.showDetails` on their job
(`targetJobId`); the jobs button at the end of the status line (ui-kit `JobsButton`, "All jobs"
on a desktop, "Jobs" on a phone, always there) runs `jobs.toggle`.

**A list that is not on screen** keeps its place: ui-kit `useListPlace` stores the row at the top of a
tab's list when it goes away (`ListPlacesProvider`, above the layouts, while the page lives) and brings it
back, whichever component draws it then. A cursor that moved meanwhile comes into view.
Rows are compared by their id: when files come or go above the view, the same row stays at the top (looked for at most 200
rows away; a list at its start stays there), and a cursor out of view stays out of it. A command that opens something at the
cursor (inline rename, the file menu) asks for the cursor with `moveTo`, so the list shows it.
Its rows are formatted as they are drawn (`FileList` asks `rowAt(index)`), so a folder's size costs nothing there.
Rows that scroll into view are drawn in the elements of rows that went away (ui-kit `row-slots.ts`): a row in view, the cursor's
row and the row pressed last keep their own, and state inside a row carries a `key` of its file (`row-reuse.test.tsx`).
The scrollbar stands for all rows. Browsers cannot draw an element of any height (Chromium cuts it at 2^25 pixels of the
device, so zoom lowers the limit), so above 6 million pixels, fewer where more than five of the device make one
(`useMostDrawn` follows zoom), `scroll-scale.ts` lets one pixel of the thumb's way stand for more of the rows. A wheel or a
finger still moves them one to one, and the thumb is put right when scrolling ends. Within eight views of an end the thumb
moves as the rows do, so no step is cut short there; that puts it off by less than a pixel of the scrollbar. A step longer
than the view is the thumb's, unless the wheel or a finger scrolls (`RowScroll.startedBy`): then frames were left out. Only `RowScroll` reads or sets the `scrollTop` of a list or record table. While a viewer is
a panel's active tab, the panel keeps the listing of the tab it was opened from, or of the one it covers when the
other panel shows that already (`usePanelViews`), so live events reach that list and closing the viewer requests nothing.

**Coming back to the window** (the same in every layout, in a browser and in the desktop app): the
core reports no changes other programs make to files, so the listings and roots shown are loaded
again when the window gets the focus it had lost or is shown again after being hidden. The
infrastructure's `window-signals.ts` reports these moments (`Platform.onWindowSignal`) and leaves out
the focus moving into a plugin's page and back, where `document.hasFocus()` stays true; web-core
`sync/window-return.ts` decides, at most one reload a second, so a return that reports both the focus
and the visibility loads once; `features/panel/use-reload-on-return.ts` reloads the queries. A request
already running is left to finish, and the old rows stay until the new listing is there. Everything
else is kept current by live events, so TanStack Query's own `refetchOnWindowFocus` is off (except for
thumbnails, whose tokens expire while a page is hidden). Limit: with the focus in a plugin's page, the
browser tells fdash nothing about the window losing the focus or getting it back, only about being
hidden and shown.

**Status line and messages** (owner decision 2026-12-21, brief 11.6, 11.7 item 13): the app's
messages left the header. `useShellNotices` posts them through `useStatusMessages` (an info, or an
error where something failed); web-core `status/status-messages.ts` decides what shows
(`statusLineMessage`: the posted message while it lasts, an info `STATUS_INFO_MS`, one with an
action (`StatusMessageAction`: a button after the text that runs a command by id, such as Undo)
`STATUS_ACTION_MS`, an error until dismissed, else the first standing one from `standingMessages`: reconnecting, settings that could
not load, invalid keys) and `status/status-commands.ts` acts on it (`status.openMessage` opens
the jobs list and dismisses it, `status.dismissMessage`). An explicit reload (`view.refresh`: the
key, the action bar, a menu, pull to refresh) posts an info when the listing loaded
(`BrowseContext.reloaded`, "Reloaded /work/dst", "Roots reloaded"); automatic reloads from live
events and on coming back to the window post nothing, a failed reload shows its error in the panel. `LayoutProps.status` carries it; ui-kit
`StatusLine` draws a panel's count (`PanelCount`), the message (icon, text, ellipsis; a button
when it can be opened, an X where the layout asks for one) and the jobs button at its end. The
dual layout's status lines sit under the jobs row in a grid that follows the splitter
(`STATUS_COLUMNS`: the left line, the divider, the right line, then All jobs in ui-kit
`StatusLineEnd` as a fourth column); the messages are ui-kit `StatusBand` (owner decision
2026-12-21), the live region laid as an absolute grid child over columns one to three, so it
starts at the left panel's left edge and ends where All jobs starts without measuring anything:
while a message shows it draws the status line's surface over both counts and the divider (the
counts stay for screen readers), the text cut with an ellipsis and an error's X at its end; while
none shows it is empty, transparent and lets presses through. The phone's line carries the
messages in the count's place (the count stays for screen readers). Status line buttons use the ui-kit `Button` size
`line`: as high as the line, their press area the button itself. A job tile's (chip's or row's) Start, Retry or
Answer and its X are `EmbeddedButton`s at its ends, the tile their host: their targets lie over
the label, clipped by the tile, which draws its edge as an inner outline, so no target lies outside
the tile and none misses its edge; a row's text keeps clear of the targets (`EMBEDDED_CLEAR`). The conflict question stays in `JobQuestions`, outside
the layouts.

**Mouse** (owner decision 2026-12-20, brief 11.6): the file lists report mouse and pen buttons
(`FileList` `onListPointer`, left clicks through `onRowClick`); `useListMouse` feeds them to the
web-core pointer policy in the mode of the setting "Mouse selection" and runs its intents:
workspace actions, the file menu at the pointer (`useShellMenus`; its `MenuScope` puts
`menuScope` into the command context, so file commands and Properties act on the cursor row alone
when the menu was opened on an unmarked row), or `entry.openInNewTab` (middle click on a folder).
Shift+F10 and the ContextMenu key run `entry.contextMenu`, which opens the menu at the cursor row.
A middle click on a tab runs `tab.close` with `targetTabId`. Lists, tab strips, the path row and
open menus keep the browser's context menu away (a right click on the path row opens the path menu
with Copy path at the pointer); text fields keep it. One place decides it: `UiRoot` installs the
ui-kit browser menu guard (`browser-menu-guard.ts`) on its document, which prevents `contextmenu`
on areas marked `NO_BROWSER_MENU`, on the page itself (`html`, `body`: where the event lands while
a modal menu holds the pointer) and on the release of a right press that began on a marked area,
because Linux and macOS send the event on the press and Windows on the release.
While the right button is held on a row, a ring beside the pointer fills over the hold
(`web-core/listing/hold-indicator.ts`: `holdIndicator(state, time)` from the pointer policy's
state, shown after `HOLD_INDICATOR_DELAY_MS`; `useListMouse` keeps it with a second timer and
drops it when `holdPending` ends; the layouts' `ShellFrame` draws the ui-kit `HoldIndicator` from
its `hold` slot, which fills by a CSS transition).

**Panel splitter** (dual layout only): the ui-kit `Splitter` reports pixels and keys,
`dual/use-split.ts` turns them into a ratio with `web-core/layout/split.ts` (minimum panel width
`PANEL_MIN_WIDTH_PX`, equal to `--fd-panel-min-width`) and keeps it in this browser (`DeviceState.split`); the
layout passes it to its grid as `--split`.

**Inline rename** (owner decision 2026-12-22, Total Commander style). The rename command
(`entry.rename`) decides where the name is edited: `renameUi(context.input)` (web-core
`commands/inline-rename.ts`, the input as `decideInput` decided it) gives `inline` on fine input
and `dialog` on coarse; a name that is not valid UTF-8 always goes to the dialog, which explains
its `%XX` form. An inline rename puts the cursor on the edited row and requests the rename action
with `inline` (panel, tab, name, folder). `useFileActions` holds it like a dialog and runs it the
same way (same plan, core validation and conflict handling); `FileDialogs` draws no dialog for it.
`features/files/use-inline-rename.ts` keeps the edited text and its selection (web-core
`names/name-range.ts`: the first F2 selects the base name, a further F2 toggles between it and the
whole name), checks Enter (`names/inline-rename-check.ts`: unchanged closes, invalid or a name a
shown entry has keeps the editor open with the reason) and moves the cursor to the new name once
the listing shows it, if it is still on the old one. Its editor reaches every tab list through the
`ShellFrame` slot `inlineEditor` (a context `TabList` reads), and ui-kit `FileList` draws it in the
row's name cell (`editor`, the primitive `InlineNameEditor`). The editor holds the focus, so the
app keymap sees a text field (only Escape, which the editor takes first); Enter submits, Escape and
focus leaving cancel, Ctrl+A is the browser's, other function keys are swallowed, and pointer events
do not reach the list. When it ends and the focus went nowhere else, the list takes it back.
`tooling/architecture/src/layout-selection.test.ts` enforces this: no file but the allow-listed
selection point and policy files reads the layout or compares with a layout name, a layout's
folder is imported only by `layouts.ts`, the input type is read, compared with or spelt out
(`"fine" | "coarse"`) only in the listed ui-kit primitives and web-core decisions (apps/web,
ui-kit and web-core are scanned), and apps/web imports neither `Dialog` nor `Sheet` outside an
allow-list with reasons (empty).

**Phone UI** (after MiXplorer, owner decision 2026-12-20): two-line rows with a type icon chosen by
web-core `rowIcon` (the core's kind, or a plugin file type's own icon, OQ-7), the name, `date | size` and a folder's item count
(`childCount` from the core). A tap on the icon toggles the row (`tapRowIcon`), a tap elsewhere
opens it (`tapRow`), a long-press selects or extends (`longPressRow`). The action bar (`ActionBar`,
items from `web-core/commands/action-bar.ts`) is a row of icon buttons named by their commands; in
selection mode it starts with Done and the selected count over the size (`selectionSummary`),
which opens the selection menu. Its buttons are one user-ordered list per mode (user settings
`actionBar`, decoded by `web-core/commands/action-bar-order.ts`): `ActionBar` measures how many
buttons fit (a `ResizeObserver` on the bar; a slot is the More button's width and the gap, the
`--fd-hit-area` on touch) and reports it (`onSlotsChange`); the shell keeps the slots per mode
(`features/shell/use-action-bar.ts`, estimated from the width until measured) and web-core puts
the first items on the bar and the rest in More. Properties (`selection.info`) shows `selectionInfo` in a `Modal`
(a sheet on touch).
The breadcrumb row reads like the path, `/media/Deep/level 1` (the roots crumb is the leading `/`, named "Roots"; copying all crumbs gives the exact text form; in both layouts). It shows the tab's trail (`TabState.trail`, kept by `workspaceReducer` through `trail.ts` for every action that moves a tab): going up along it keeps the deeper crumbs, opening a folder off it starts a new trail, and so does a typed path or a loaded address that changes the folder (`navigate` with `freshTrail`), even to a folder on the trail; a typed path or address the core does not find is still opened (`GET /fs/parse` gives its structured form) and shows the listing's "does not exist" error; the folder shown is the `aria-current` crumb. A row too long for its space scrolls sideways (`useDragScroll`: native pan by finger, which the tab pager leaves alone, mouse drag and wheel) and a ⋮ path menu. Pull to refresh is a
spinner (`PullIndicator`), drawn by the feature module `pull-to-refresh` through `listOverlay`
from the gestures it follows (`listGesture`) and the listing query's fetching state.
