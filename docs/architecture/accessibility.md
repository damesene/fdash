# Accessibility (M6 item 11)

Part of the [architecture overview](../architecture.md).

Target WCAG 2.2 AA (brief 11.10, `docs/progress/m6-accessibility.md`).

- **Focus indicator**: one ui-kit constant, `FOCUS_RING` (`focus-ring.ts`), with an inset form for
  controls inside a tight row and an outlined form for list rows: a ring in `--fd-focus-ring`
  (3:1 on every surface) plus a transparent outline that forced colours paint. `styling.test.ts`
  refuses `outline-none` elsewhere except in listed containers that draw their own focus.
- **File list**: the cursor row is the list's focus indicator; drawn on fine input and, on any
  input, once a key was pressed in the focused listbox (`data-keyed`, `useKeyedFocus`). A selected row shows
  a check mark in place of its icon or thumbnail. An option's description reads its metadata
  (`apps/web/src/ui/row-description.ts`). The inline rename field lies over its row in a layer
  next to the listbox (`FileRowEditor`), never inside an option.
- **Tab strip**: the scrolling strip holds the tablist and, after it, New tab. Shift+F10 or the
  ContextMenu key opens the menu of the focused tab and of the path row (`menu-key.ts`).
- **Jobs panel**: `CornerPanel` marks its panel `data-key-panel` and moves focus to its
  `[data-autofocus]` row only when opened by a key, giving focus back when it closes. The jobs
  list is a roving list (`useRovingRows`); the focused row's id flows back as `focusedJobId` into
  the command context, and the platform's focus kind `panel` lets the `jobs.` and `job.` commands
  run there while F-keys stay blocked (`key-press.ts`).
- **Keys**: Tab and Shift+Tab switch panels in a file list and in a viewer while `panel.focusOther` can run, and
  otherwise (one panel, a window of its own) keep their browser meaning (`PASS_WHEN_DISABLED`). In a viewer they do so
  wherever the focus is, as its kind asks for them (`tabKeys`), except in the text viewer's rows "Find" and "Go to line", where Tab goes through their controls; in a plugin's page of its own they are the page's.
- **Buttons of a panel**: `panel.focusButtons` (Alt+F10, two panels only) puts the focus on the first button of the active
  panel, its first tab. The arrow keys, Home and End walk through its tabs, then its path row or viewer header; Enter
  or Space presses, Escape goes back to the list or page, Tab and Shift+Tab switch panels. The rows are marked in ui-kit
  (`button-rows.ts`), `button-walk.ts` listens only while the focus is on them, and the platform's focus kind is `buttons`.
  A menu or dialog opened from a button interrupts the walk, which goes on when it closes. Some desktops and tools may
  take Alt+F10 (GNOME, the NVIDIA overlay; from general knowledge, not tested); it can be changed in the shortcuts.
  A page's own toolbar is not part of the walk: the page has keys for it.
- **Sortable lists**: a click or tap on a handle opens `SortableMoveMenu`; dragging and keys stay.
- **Viewers**: the frame host learns that focus entered the iframe (`focusEntered`), and a page's
  `giveBackFocus` moves focus to the last button of the viewer's header, or to its heading where it has none (`focusFrameHeader`). The frame is elsewhere in the document than its header, so
  the slot stands for it in the Tab order (`FrameSlot`: a group with `aria-owns` that hands the focus to the page) and a guard on
  each side of the frame catches a focus that leaves it. The frame's name says the file and the viewer. A
  viewer is a region, not a modal dialog. The keys
  of the tab's kind come first (`tabKeys`), and commands on files are off, as a viewer lists none. A view that appears takes the focus only when nothing else has it
  (`focusIsFree`), so a viewer that opens late never takes it from a dialog. Its page gets the focus once it has
  started: a page that is loading would swallow the keys, Escape among them (`FrameDesk.focusPage`).
- **Keys of the built-in viewers**: with two panels Tab does not reach a page's toolbar, so its buttons have keys, which
  their tooltips name. Images: Page Up and Page Down (Left and Right while fitted), Home, End, `+`, `-`, `0` (fit), `1`
  (actual size). PDF: Left and Right, Home, End, `+`, `-`, `0`. Retry, shown when a file could not be read, has no
  key: Escape and F3 open the file again. The text viewer: Home and End go to the ends of the file, Alt+Z switches word wrap, Alt+N line numbers, Alt+O Follow, Ctrl+F opens "Find" (Enter next, Shift+Enter previous, Alt+C match case), Ctrl+G "Go to line"; its own scrollbar for large files is no tab stop, as a browser's is none.
- **Motion and zoom**: every transition or animation has a `motion-reduce:` partner
  (`styling.test.ts`); touch areas that pan add `touch-pinch-zoom`.
- **Targets**: coarse input gives the status line's `line` buttons at least 24 × 24 px inside the
  line (`--fd-line-target`, `--fd-line-min-height`; brief 11.7 item 11).
- **Title and overlay**: `useDocumentTitle` sets "folder - fdash" through `Platform.showFolderInTitle` (the app part is the page's own title); the
  restart overlay is a modal dialog that holds the focus.
