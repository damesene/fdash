# Viewers as tabs: plan

Plan, 2026-12-25, for ADR-0038 (tab kinds, a frame layer, detachable windows). Steps 1 to 6 and
8 to 10 are built and part of release 0.9.0 (owner, 2026-12-25); step 7 was measured and dropped, step 11 waits for the
Electron spike. File names are those of commit `2b3a9293`. When the plan was written the code was read, nothing was run. What could not be known from reading is marked **(unverified)**.

Sizes are guesses of changed lines with tests: S under 300, M 300 to 1,000, L 1,000 to 2,000.

## 0. In short

- Eleven steps. Each is merged alone and leaves the app working. Steps 1 to 3 change nothing the user sees, step 4
  almost nothing, step 5 is the visible change.
- A viewer opens as a tab in the panel opposite the tab it came from (3.1; first built in the same panel). Escape closes it, F3 leaves it open;
  both go back to the tab it came from.
- A viewer gets half the window in the dual layout, where it had the whole window before. Its header has **Move to a new
  window** for more room (3.2; first built with a **Full window** button instead).
- The one hard rule of the frames: an iframe is never moved in the document. One layer holds all of them.
- There is no warm page of a closed viewer: measured in step 7, it gains at most 6 ms.
- The biggest open risk is in the last step: moving a live page between Electron windows needs `WebContentsView`s
  instead of iframes, and a view lies above everything the app draws (section 5.1).

## 1. The code today

### 1.1 Where a tab is assumed to be a folder

| Place (`packages/web-core/src` unless named)                                                                                                              | What it assumes                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `workspace/workspace-state.ts`                                                                                                                            | `TabState` is flat: `location`, `history`, `selection`, `cursor`, `sort`, `viewMode`, `showHidden`, `trail`    |
| `workspace/workspace.ts`                                                                                                                                  | One reducer for tabs and folders; `navigate`, `back`, `select`, `setSort` act on the active tab whatever it is |
| `workspace/tab-move.ts` (`copyTab`), `tab-replace.ts`                                                                                                     | A copy is made of the folder's fields; locked tabs are compared by `location`                                  |
| `workspace/mounts.ts`                                                                                                                                     | `mountsInUse` and `leaveMounts` read `tab.location`                                                            |
| `workspace/single-layout.ts` (`snapToPage`)                                                                                                               | A new tab starts at `activeTab(workspace).location`                                                            |
| `navigation/tab-titles.ts`, `all-tabs.ts`; apps/web `strip-tabs.ts`                                                                                       | Title and icon come from a folder                                                                              |
| `navigation/navigation-controller.ts`, `replay.ts`                                                                                                        | Every tab has a folder for the address; a change of it is a history entry                                      |
| `commands/browse-context.ts`, `cursor-commands.ts`, `browse-commands.ts`, `file-commands.ts`, `tab-strip-commands.ts`, `tab-commands.ts`, `navigation.ts` | The active tab has rows, a cursor and a folder to act in                                                       |
| `commands/when-context.ts`                                                                                                                                | Every key is computed from a folder tab                                                                        |
| `targets/target-resolver.ts`, `drag-drop.ts`, `drop-verdict.ts`, `clipboard`                                                                              | The other panel's tab is a target folder                                                                       |
| `listing/*` (`narrowing`, `pointer-policy`, `target-rows`, `touch-interaction`, `selection-info`)                                                         | A tab has a selection and a cursor                                                                             |
| `modules/{bookmarks,filter,folder-download,tab-sets}`                                                                                                     | The folder, the cursor or `tabFolders` of a tab                                                                |
| apps/web `features/panel/use-panel-view.ts` (`usePanelViews`)                                                                                             | Both active tabs are listed, always                                                                            |
| apps/web `ui/panel-parts.tsx`, `ui/layouts/dual/{dual-layout,panel}.tsx`, `ui/layouts/single/{single-layout,single-workspace,single-pages}.tsx`           | A tab is a path bar, a file list and a count                                                                   |

`folderOf(tab)` is already the only way to a folder outside the model (`tooling/architecture/src/tab-folder.ts`). The
other fields (`selection`, `cursor`, `sort`, `showHidden`, `viewMode`, `history`, `trail`) are read directly in about 20
files, and about 24 test files build a tab or a stored tab by hand.

**A danger to design against:** `rowsOf(panel)` answers the rows of the panel's active tab, and `whenContext` and
`actionItems` take their targets from it. If a viewer tab simply answered its folder there, F8 in a viewer would offer
to delete whatever row the cursor of an invisible list is on.

### 1.2 The viewer today

- `apps/web/src/features/viewers/use-viewers.ts`: one `open` viewer in React state, the "Open with" question, the
  content probe, `ViewerControls` for commands.
- `apps/web/src/ui/viewer-overlay.tsx`: the page and the dialog. `VIEWER_APP_KEYS` is Escape and F3.
- `packages/ui-kit/src/viewer-frame.tsx`: a modal Radix dialog over the window with the header (it is the window's
  title bar), the banner with Retry, the only `<iframe>` of the app, the back entry and the return of the focus.
- `packages/web-core/src/plugins/viewer-commands.ts`: `entry.view`, `entry.openWith`, `viewer.switch`,
  `viewer.close`, and `followShownFile`, which moves the cursor of the **active** tab.
- Drawn by `apps/web/src/ui/plugin-dialogs.tsx`.

### 1.3 Frame host and protocol

- `packages/web-core/src/plugins/frame-host.ts`: one host per page; the start file is given to the constructor, which
  asks at once for its content URL and rendition (`frame-prefetch.ts`).
- `apps/web/src/features/viewers/use-frame-host.ts` ties the host to a mounted iframe. `infrastructure/frame-channel.ts`
  closes the channel when the frame loads a second time.
- `packages/contracts/src/plugins/frame-protocol.ts` (version 2), `packages/plugin-sdk/src/frame-page.ts`:
  - `init` counts once, the SDK ignores a second one; a second `ready` closes the host;
  - the SDK waits for `init` without a time limit;
  - `file.show` exists in the protocol and as `onFile` in the SDK, but fdash never sends it and none of the three
    built-in viewers listens to it;
  - slots are `viewer` and `sidePanel`; `sidePanel` is declared but nothing shows one.

### 1.4 Stored workspace, tab sets, history

- `workspace/workspace-layout.ts`, version 1: per tab `location`, `cursor`, `locked`, `sort`, `viewMode`, `showHidden`.
  A damaged tab is dropped. Port `ports/workspace-layout-store.ts`, adapter `infrastructure/local-workspace-layout.ts`,
  hooks in `apps/web/src/features/workspace/`.
- `modules/tab-sets/tab-set-content.ts` stores `tabFolders(...)` and opens a set with `replaceTabs`.
- The address (`?path=`) follows `folderOf(activeTab)`. Dialogs, the viewer and the selection put a back entry on top
  (`navigation/timeline.ts`, ui-kit `useBackEntry`), so Back closes them first.

### 1.5 Commands and keys

- One chord runs one command (`keymap/keymap.ts`, `keymap/key-press.ts`). F3 is `entry.view`. Escape is `filter.close`
  (module `filter`). `/` clears the selection. The viewer gets its keys past the keymap, from the page's `key` message.
- A character typed with no binding goes to the module `filter` (`modules.type`).
- Keys pressed inside an iframe never reach the app, only those listed in `init.appKeys`. Today Alt+W or Alt+. do
  nothing while a page has the focus.

### 1.6 Phone, drags, end-to-end tests

- `ui/layouts/single/pager.tsx` is a scroller with CSS scroll snap; the shown tab and its neighbours are rendered. A
  page is remounted or moved as the user pages, which would reload an iframe inside it.
- `features/tab-drag/*` drags tabs, `features/drag/*` files, `ui-kit` `Splitter` the split. All need pointer events of
  the app's document. An iframe under the pointer swallows them.
- Page objects: `e2e/pages/{viewers,viewer-timeline,image-viewer,pdf-viewer}.ts` find a viewer as a dialog named after
  the file. Specs that use them: `desktop-` and `mobile-` `viewers`, `image-viewer`, `pdf-viewer`, `content-probe`,
  `file-types`, `filter`; `desktop-viewer-timeline`, `desktop-window-focus`, `desktop-keyboard`, `desktop-a11y`,
  `mobile-paging`, `csp`, and two in `e2e/electron/`.

## 2. Steps

### Step 1: the registry with `folder` (S to M)

**Goal.** A tab has a kind. There is one kind. Nothing changes for the user.

**New** in `packages/web-core/src/tab-kinds/`:

```ts
// tab-kind.ts
export interface TabKind<Data> {
  readonly id: string;
  readonly codec: TabDataCodec<Data>;
  title(data: Data, names: TabNames): TabTitle;
  icon(data: Data): TabIcon;
  /** The folder the tab belongs to: the address, a new tab, "copy path". */
  folder(data: Data): TabLocation;
  /** Paths inside archives the tab needs open (`mounts.inUse`). */
  paths(data: Data): readonly VfsPathDto[];
  readonly parts: TabParts;
  readonly persist: boolean;
  readonly inTabSets: boolean;
  readonly keepAlive: boolean;
  readonly detachable: boolean;
}
export interface TabParts {
  /** The tab lists entries: rows, cursor, selection, the filter, file commands. */
  readonly listing: boolean;
  readonly pathRow: boolean;
  readonly statusLine: boolean;
  readonly actionBar: boolean;
  readonly fileDrop: boolean;
}
export interface TabDataCodec<Data> {
  readonly version: number;
  /** What is stored; may leave out what is only live (history, selection). */
  encode(data: Data): JsonValue;
  /** `undefined`: damaged or of another version, the tab is dropped. */
  decode(version: number, value: unknown): Data | undefined;
}
// registry.ts: the one list
export const TAB_KINDS = tabKinds([FOLDER_KIND]);
```

`tabTitles` keeps making equal names distinct (`start`, `middle`); it now gets the kinds' titles. This is
the full shape; a field is added only in the step that first uses it.

**Files.** `workspace-state.ts` (the field `kind`), `tab-kinds/folder/`, `navigation/{tab-titles,all-tabs}.ts`,
`workspace/mounts.ts`, `modules/tab-sets/tab-set-content.ts`, apps/web `ui/strip-tabs.ts`.

**Removed.** The icon and title rules in `strip-tabs.ts` and `all-tabs.ts`.

**Check.** `tab-kinds.test.ts` in `tooling/architecture`: a tab's kind and data are read only in `tab-kinds/`. Two
dependency-cruiser rules: other code imports only the entries of `tab-kinds/`, and one kind does not import another.

**Two entries per kind.** `tab-kinds/<kind>/index.ts` is the model (data, codec, queries); the registry and the workspace
model import it. `tab-kinds/<kind>/commands.ts` holds its commands; only the command lists import it. Commands import the
workspace model, which imports the registry, so one entry for both would be a circular import.

**Where the icon and title of a viewer come from.** From the context argument (`TabNames`), never from stored data. It
gets `viewers`, the viewers of the plugins by id with name and icon, when step 5 needs it, and `pages` in step 8; `icon`
then takes the context too. So an updated plugin shows its new icon at once, and a plugin that is gone falls back to the
file's name and a plain icon. Only the file's name is in the data, as the kind needs it before any plugin is known.

**Tests.** The registry refuses two kinds with one id. The codec and its round trip over the whole registry come with the
stored form in step 2.

### Step 2: folder data moves into `data` (L, mechanical)

**Goal.** A tab is `{ id, kindId, kindData, locked }`. Still no change for the user.

**As built.** `TabState` keeps its name and flat callers ask `folderData(tab)`, `activeFolder(...)` or `listedFolder(tab)`;
the questions to any kind are in `tab-kinds/tab-questions.ts`. `openTab`, `NewTab` and `ReplacementTab` still take a
folder; kind, slot and `opener` come with step 5. A stored layout of version 1 is discarded. The sketch
below is the first idea.

```ts
export interface Tab<Data = unknown> {
  readonly id: string;
  readonly kind: string;
  readonly data: Data;
  readonly locked: boolean;
}
export type FolderTab = Tab<FolderData>;
/** The tab as a folder tab, `undefined` for another kind: the only way to selection, cursor, sort. */
export function folderTab(tab: Tab): FolderTab | undefined;
export function folderOf(tab: Tab): TabLocation; // asks the kind
```

- The reducer splits: `workspace.ts` keeps what concerns tabs (open, close, move, lock, activate),
  `tab-kinds/folder/folder-reducer.ts` gets `navigate`, `back`, `select`, `setSort` and the rest:
  `reduceFolder(data: FolderData, action: FolderAction): FolderData`. Both files end well under 300 lines
  (`workspace.ts` is near the limit today).
- `openTab` takes `{ kind, data }`, a slot and `opener` (used from step 5). `openFolderTab(...)` builds the action for
  the callers of today.
- An action for a folder does nothing on another kind.
- Stored layout version 2: `{ kind, dataVersion, data, locked }`. Version 1 is discarded
  (AGENTS.md, until v1).

**Order inside the step.** First `folderTab()` and a test helper `aFolderTab({...})` in `web-core/testing`, with the
shape unchanged. Then the shape. So the large commit only touches the model.

**Removed.** The flat `TabState`; `Pick<TabState, "location">` types.

**Check.** The one of step 1 covers `kindData` too and replaces `tab-folder.test.ts`.

**Tests.** The existing reducer tests stay as they are apart from how a tab is built. That is the proof of "no change".

### Step 3: the shell asks the kind (M)

**Goal.** The shell draws a tab by its kind's content and parts. Still only folders.

```ts
// apps/web/src/tab-kinds/tab-content.ts
export interface TabContent {
  readonly Panel: ComponentType<PanelContentProps>;      // the dual layout
  readonly PathRow: ComponentType<PathRowProps> | null;  // the phone, above the pages
  readonly Page: ComponentType<PageProps>;               // the shown page of the phone
  readonly Neighbour: ComponentType<NeighbourProps>;     // a page beside it: never live
}
export const TAB_CONTENTS: Readonly<Record<string, TabContent>>; // the one list in apps/web
```

- `Panel`, `SingleWorkspace` and `SinglePages` lose the path bar and the list; they become the folder's content under
  `apps/web/src/tab-kinds/folder/`. The layouts keep the frame around them.
- As built, a tab lists entries when it has a folder's data (`activeFolder`, `listsEntries`). There is no `parts.listing`
  beside it that could disagree; `parts` comes in step 5 with the first part a viewer switches off.
- Rows exist only for a tab that lists: `usePanelViews` lists nothing for others and `rowsOf` answers none.
  The danger of 1.1 is closed here, before a second kind exists.
- New when key `hasListing` (`packages/contracts/src/when/when-keys.ts`, then `pnpm gen:rust-contracts`, as the Rust core checks
  the names). For a tab without a listing `inFolder`, `folderWritable` and `rootWritable` are false, so plugin commands
  and file commands are off with no change of their own.
- **To belong to a folder is not to list one.** Commands ask `folderOf(activeTab) !== null` in their code, not a when key,
  and a viewer will answer with its file's folder. Without a change, New folder, upload, paste, plugin commands without a
  `when`, drops on the tab or panel, and parent, back and forward would act on a folder nobody sees. So they move to
  `listedFolder(tab)`, which is `null` without a listing. `folderOf` stays for the address, history, a new tab, copying
  the path, bookmarks of the place and the folders offered in pickers. All callers are gone through once in this step.
- `navigateIn` treats a tab that is not a folder like a locked one: the folder opens in a new tab. Bookmarks, typed
  paths, Go home and Back all pass there already.
- `resolveTransferTarget`: a tab without a listing opposite answers "ask", as the roots overview does.
- The filter takes typed characters only in a tab that lists.

**Check.** `layout-selection.test.ts` is extended: no component compares a kind; `TAB_KINDS` and `TAB_CONTENTS` hold the
same ids.

**Tests.** A made-up kind without a listing (in tests only) next to a folder: no file command is enabled, F5 from the
other panel asks for a target, typing opens no filter, drops on its panel and its tab are refused, New folder, upload, paste, parent, back, forward
and a plugin command without `when` do nothing. This test guards every later kind.

### Step 4: the frame keeper and the frame layer (L)

**Goal.** The iframe moves out of the dialog into one layer. The viewer still covers the window and looks as today.

```ts
// packages/web-core/src/frames/frame-keeper.ts: pure, clock injected
export interface FrameKey {
  readonly tabId: string;
  readonly page: string;
} // page: plugin, version, page file
export interface LiveFrame {
  readonly id: string;
  readonly key: FrameKey | null;
  readonly visible: boolean;
}
export interface KeeperState {
  readonly frames: readonly LiveFrame[];
  readonly wakeAt: number | null;
}
export type KeeperEvent =
  | { readonly type: "tabs"; readonly shown: readonly FrameKey[]; readonly open: readonly FrameKey[] }
  | { readonly type: "retry"; readonly tabId: string }
  | { readonly type: "tick" };
export function keepFrames(
  state: KeeperState,
  event: KeeperEvent,
  now: number,
  limits: KeeperLimits,
): KeeperState;
```

- `apps/web/src/features/frames/`: `frame-layer.tsx` (the only place with frames), `use-frame-host.ts` (moved here),
  `frame-slot.tsx` (an empty box a content draws where its page belongs), `frame-desk.ts` (rectangles, failures, Retry).
- As built, the keeper has no clock: only the warm page of step 7 needs one, and `wakeAt`, `tick` and `key: null` come
  with it. The limit of hidden frames is 0 until step 5.
- ui-kit: `PluginFrame`, the bare iframe with the sandbox and test id, replaces the iframe in `ViewerFrame`.
- Frames are drawn in the order they were made and never sorted, as sorting moves elements.
- **The rectangle.** A `ResizeObserver` does not see a box that moves without changing its size. The slot reports again
  on a resize of the slot, on a resize of the window, and after a change of the layout (split, footer, jobs row).
- **The shield.** Frames take no pointer events while tabs, files or the splitter are dragged or a menu is open. One
  flag of the layer, set at one place. **Moved to step 5**: a frame over the whole window has nothing beside it to drag,
  and dialogs block the pointer by themselves.
- **Not a modal dialog any more.** A modal dialog makes everything outside it unreachable, the layer included. The full
  window viewer becomes a region named after the file; the shell under it is `inert`. It is used again in step 5.
- The layer lies under menus and dialogs.
- Files dropped on the viewer's header are refused: the drop zones ask for the element under the pointer, which is no list
  (e2e). A drop on the page itself goes to the page's own document, which fdash does not see, until step 9.
- **The layer is a sibling of the layout**, not inside it. A change from the dual to the single layout replaces the whole
  composition; the iframe must stay the same object. A component test proves it.
- **A hidden frame keeps its last rectangle** and is only hidden. A size of zero would make pages lay out again, lose their
  scroll position or draw nothing when they are shown again.
- **Keys while the full window region is shown.** Without a modal dialog the shell's key handler hears keys pressed in the
  viewer's header, and F8 there would delete the row behind it. While the region is shown only the viewer's keys run. One
  web-core function decides which keys run, before the keymap is asked; no component checks it.

**Removed.** `ViewerFrame`'s Radix dialog.

**Checks.** `plugin-frames.test.ts`: `<iframe>` only in ui-kit `PluginFrame`; `PluginFrame` only in `features/frames/`.

**Tests.** Keeper: unit and property tests (never above the limit, a shown frame is never dropped, no frame twice).
Component test: the iframe element is the same object after tabs, order and slot change. E2e: `viewers.ts` finds a
region instead of a dialog; the specs stay as they are. New: F8 with the focus on a header button deletes nothing.

### Step 5: the kind `viewer` (L, the visible change)

**Goal.** Viewers are tabs, several at once, on the desktop and the phone, restored after a reload.

```ts
// packages/web-core/src/tab-kinds/viewer/viewer-data.ts
export interface ViewerData {
  /** `<plugin>/<viewer>`; no version, so an updated plugin opens it with its new page. */
  readonly viewerId: string;
  /** The file shown now; a page that steps on changes it. */
  readonly file: { readonly path: VfsPathDto; readonly name: string };
  /** The tab it came from; forgotten when that tab closes. */
  readonly opener: string | null;
}
export function openViewer(context: ViewerOpenContext, file: ViewedFile, viewerId: string): void;
export function leaveViewer(context: BrowseContext, how: "close" | "keep"): void;
```

- Closing a tab with an opener that still exists activates the opener, not the right neighbour. Other tabs behave as
  today. The opener is stored by its place in the layout, as ids are new after a reload.
- Keys of a kind: `keys(keymap)` answers the chords that mean something else while its tab is active. For a viewer:
  Tab and Shift+Tab are `panel.focusOther` where that can run (owner, 2026-12-25), Escape is `viewer.close`, and whatever chord `entry.view` has is `viewer.back`. `keyPressAction` asks the kind first.
  So Escape does not fight with `filter.close`, and a user's own key for View works both ways.
- `frameAppKeys(keymap)` lists the chords a page hands back: those of the kind and of the tab commands (`tab.*`,
  `panel.focusOther`, whose Tab and Shift+Tab only a viewer hands back, `panel.focusButtons`, `jobs.toggle`). The page gets them when it loads.
- **Live pages follow settings.** A page gets `appKeys`, settings and language only in `init`, and now lives for hours. A
  new message `context.changed` (contracts and SDK, `page.onContext`) brings them when they change; the keys take effect in
  the SDK by themselves. A reload of the frame would lose the page's place, so it is not used. The Rust core gets the
  changed schema with `pnpm gen:rust-contracts`.
- **Back.** There is at most one back entry for viewers, and it belongs to the **active** viewer tab. It is there exactly
  while a viewer tab is active: it is set when one is activated and also after a reload, and taken away when a folder tab
  is activated. Back on it does what Escape does for that tab. Today's back entries do not do this by themselves:
  `recordNavigation` drops them on a folder change, the newest closes instead of the shown one, and after a reload none is
  there. The timeline gets this as state of its own next to `backEntries`, unless a simpler model with the same behaviour
  is found. It is designed and tested in web-core before the kind is added.
- `followShownFile` puts the cursor of the **opener** on the file, if the opener shows that folder.
- Commands: `viewer.back`, `viewer.close`, `viewer.switch`, `viewer.fullWindow`. They live in the kind's folder.
- Content: a header row (icon, name, Open with, Full window, Close) and the slot. In a panel it is not the title bar;
  only the full window form takes the insets of the window buttons (`TITLE_BAR_INSETS`).
- Phone: the viewer is a page of the pager. The frame is visible only when the pager is at rest; while it glides, the
  slot shows the icon and the name.
- The shield of step 4: frames take no pointer events during a drag or while a menu is open.
- A frame takes the focus when it is made. After a reload it must not: the start sets the focus.
- Only the shown viewers load after a start. The others load when they are first shown.

**Removed.** `open` in `use-viewers.ts` (the "Open with" question stays), `viewer-overlay.tsx` but for `OpenWithDialog`.

**Checks.** Deleting `tab-kinds/viewer/` and its two registry lines still builds (`check:module-removal` learns kinds).

**Tests.** Back: a folder change in the other panel while a viewer is active; two viewers and Back on the one shown;
Back right after a reload; a viewer left for a folder tab. A tab set whose folder is also that of a locked viewer opens that
folder (`replaceTabs` compares with `folderData`). Model: opener, close, full panel, the same file again, archives. E2e: two viewers and switching without a
reload (a counter in a test page keeps counting), Escape, F3, reload, moving a viewer to the other panel without a
reload, a tab set without viewers, F8 in a viewer does nothing, phone paging past a viewer, focus. Rewritten:
`viewers.ts` and the specs that say "closed" for Escape.

**Docs.** `docs/architecture/{layouts,plugin-pages,stored-state,accessibility}.md`, `docs/testing.md`; the wording for the
brief is in section 6.

**As built** (where it differs from the above):

- **Icon and name.** A manifest has no icon for a viewer, so the tab has a file icon. The name is the last part of the
  path, so `ViewerData` holds the path alone and nothing can disagree.
- **Two entries of a kind** in web-core: `index.ts` (the model) and `commands.ts` (its commands), as commands import the
  model of all kinds and one entry would be a circle.
- **`viewer.fullWindow` and `viewer.inPanel`** are two commands instead of one with two names: a button always says
  what it does, without a when key.
- **Back** is as in 3.3, one entry kept by `NavigationController`. **Back to a folder** that was left in a viewer's or a
  locked tab shows the tab of the same panel that has this folder already; a new tab is opened only without one.
- **The jobs panel** is portalled beside the `inert` layout, so it is not drawn while a viewer covers the window and is back,
  pinned or not, afterwards (`CoveredArea` in ui-kit, for every floating panel). The jobs key shows the layout again
  with the panel. (All three went with the form, 3.2.)
- **A dialog in front.** Everything portalled comes after the frame layer in the document, so a dialog opened while the
  content probe runs stays in front and keeps the focus (e2e).
- **The frame is named** "hello.txt, Text viewer" and follows the page to another file.
- **3.6 in part.** The page itself says that its file cannot be read, with Retry. A message of fdash with Show folder is
  not built.
- **`check:module-removal`** did not learn kinds: viewers are core (ADR-0031), so removing them is no case to prove.
- **Going back to the list** loads nothing and shows the same rows: the panel keeps the listing of the opener while a
  viewer is its active tab, and every tab's list keeps its place while the page lives (review of step 5, M1 and M2).
- **`context.changed` is the whole context**, not what changed (M3). There is no event for plugin settings saved in
  another window, so an open page does not hear of those.
- **Back closes viewers one by one** when it lands on another one; only after a locked one it does not.
- **F5 in a page** goes to fdash, where Copy is off in a viewer, else the browser would load the whole app again.
- **The focus waits for the page to start.** A page that was still loading had the focus and lost the keys pressed in
  it, so Escape right after Enter did nothing now and then; until it starts, the keys go to fdash.
- **Files dragged from the computer** over a page are refused by the frame's cover and by the SDK in the page.
- **A restored viewer without a touch layout** says on a phone that it cannot be shown, and offers another viewer.
- **Left for later steps** (review): a file that is renamed or deleted while it is viewed; stepping before the opener's
  list was ever shown.
- **A filter's field** no longer takes the focus when it is drawn again; the list has it after a viewer (`focusTaken`).
- **Hidden frames** stay at 4 and 1. Measured once in headless Chromium on Windows, private memory of the renderer: 73 MB
  with a list, then 20 MB more for each of two texts (one of 566 KB) and 12 MB for each of two photos, all left hidden. Not
  measured: pdf, a phone, processor time of hidden pages.

This is the largest step. If it grows past its size, the phone page is split off: until then the phone uses the full
window form from step 4.

### Step 6: the view state (M)

**Goal.** A viewer that is loaded again is where it was: after a reload, or after its frame was dropped.

- Contracts: `FRAME_RPC["state.save"]` with `{ path, state: JSON }`, at most 16 KiB; `init.state`; capability `frame.state`.
  SDK: `page.saveState(state)` (sends at most every 300 ms, and at once when the page is hidden), `page.state`.
- `ViewerData` gets `state: { file, value } | null`. A state counts only for the file it was saved for.
- Built-in viewers: text saves its position, pdf the page and zoom, image the zoom.

**Tests.** Too large or invalid state is refused; a page that ignores it works as before; e2e: a reload keeps the
position in each viewer. The SDK gets a minor version.

**As built** (where it differs from the above):

- **`ViewerData.state` is the bare state**, not `{ file, value }`: a change of the file or of the viewer drops it in the
  one place that makes the change, so a state of another file cannot exist.
- **A state that is too large or not JSON** throws in the page (`FrameCallError`), and fdash's side of the frame refuses it
  as well. A stored one that cannot be used is dropped, and the tab opens at the start.
- **Text** saves the number of characters above the first line in view, which holds in a panel of another width. Going
  there reads the file up to that place; further on than 16 MiB it starts at the top. Who scrolls, or presses a key or
  the pointer in the text meanwhile, stays where they are.
- **pdf** comes back to the top of the page in view, **image** to its zoom, not to the part of the picture. A document
  whose pages differ in height comes back right in Chromium (e2e): the pages above grow when they are drawn, and the
  browser's scroll anchoring keeps the view. A browser without scroll anchoring could end on another page and save that
  one **(not tried)**.
- At most the last 300 ms before a reload are lost, as a page that goes can no longer reach fdash.

### Step 7: the warm page (M): measured and dropped

**Result (2026-12-25).** The step was to be built only if a warm page shows the pdf viewer, or two of the three viewers,
100 ms or more earlier in the median. It does not, so it is not built, and there is no setting for it.

Measured with a rough prototype of what is described below, thrown away afterwards: from the key press to the first
frame with the content (of an image the picture, not its placeholder), in headless Chromium against a local server on
the development computer (Windows, 16 threads), which did nothing else. Each number is the median of 20 openings of one
file, the first opening of the page left out, in two runs.

| Viewer | Page loaded each time | Warm page    | Gain      | First opening of all |
| ------ | --------------------- | ------------ | --------- | -------------------- |
| text   | 29 and 28 ms          | 35 and 36 ms | -6, -8 ms | 61 to 73 ms          |
| image  | 40 and 40 ms          | 34 and 35 ms | 6, 5 ms   | 76 to 94 ms          |
| pdf    | 91 and 91 ms          | 85 and 85 ms | 6, 6 ms   | 128 to 141 ms        |

- A page takes less than 100 ms in all, so no way of loading it could gain 100 ms. What pdf still takes with a warm page
  is reading and drawing the document.
- **Memory.** After the last viewer closed, the renderer had grown by 2 to 4 MB more with a hidden warm page of text, by 2
  to 3 MB more of pdf, and by no more of image (private memory, after a garbage collection, one sample per run). Most of
  what a viewer took stays with the renderer either way (pdf: 70 MB before, about 165 MB after).
- **Not measured:** a phone, a slow computer or a remote server, where the gain may be larger.

What would have been built:

**Goal.** Opening the next file with the same viewer shows no page load.

- When the last viewer tab of a page closes, the keeper drops its frame and loads the **same page fresh and hidden**. It
  says `ready` and gets no `init`. The next open takes it, gives it the file, and `init` goes out at once.
- `FrameHost` takes its file later: `new FrameHost(deps)`, then `host.start(start: FrameStart)`. The prefetch of the
  content URL and the rendition moves to `start`. A warm page that does not say `ready` in time is dropped silently.
- Keeper: `warm` frames, one per viewer page, released after the setting's time.
- Device setting **Keep closed viewers ready** (`layout/device-settings.ts`): off, 1 minute, 5 minutes, 30 minutes.
- The viewer's timeline check (`desktop-viewer-timeline.spec.ts`) measures it. If the gain is not worth the memory, the
  step is dropped; nothing else depends on it.

**Tests.** Keeper with a fake clock; no message with a file reaches a page before it is taken; e2e: the second open adds
no request for the page's files.

### Step 8: the kind for plugin pages (M to L)

**Goal.** A plugin can open its own page as a tab. Shelve is the first user.

- Manifest: `pages: [{ id, title, page, icon?, mobile }]`; a command may name a page to open. Slot `tab` in `init`. The
  manifest schema is also checked in the Rust core (`check_manifest.rs`, generated types), so it changes there too.
- `init.files`: the marked files of the start. File calls of the page are limited to what the user handed over. The host
  must check this; for viewers it does not limit reading to the shown file today.
- The tab opens in the inactive panel, on the phone as a tab like any other.
- `sidePanels` in the manifest is unused. Proposal: remove it here, before the SDK is public.

**As built (2026-12-25), with the design of Shelve (its first user) in hand.** Where it differs from the lines above, this
holds.

- **Manifest.** `contributes.pages: [{ id, title, page, mobile }]` and `contributes.commands[].page`. fdash opens the page
  itself, without a call to the plugin's server code. Capability `frame.tab`. `sidePanels` is removed.
- **The tab.** A new one for every run of the command, as each has its own files. Escape stays with the page; Back shows the
  list and leaves the page open.
- **`init.files`.** The marked files, or the row under the cursor; empty when there was nothing. They are kept in memory and
  never stored, and the first state the page saves (`state.save` without a path) replaces them. So a page tells "nothing was
  handed over" (an empty list) from "gone after a restart" (no list and no state).
- **A copy** of the tab starts without the state (unlike 3.16): the state may name work that only one page may write to.
- **Left out: file calls.** A page in a tab cannot list or read files, not even those handed over: the calls are refused
  with `UNSUPPORTED`. Shelve does all its reading in tasks, and "only what the user handed over" would need a check of
  folders and of links in the core. The plugin guide says so.
- **Left out: a window of its own** for such a tab (step 10 serves viewers only). A detached window has neither plans nor
  jobs, which is what such a page is for. The plugin guide says so.
- **Left out: `icon`** of a page. The tab has the icon of plugins. It can be added without breaking a manifest.

### Step 9: dropping files on a page (S to M)

Capability `frame.drop`, message `files.dropped`. The drop zone is the slot, the shield keeps the iframe from taking the
pointer. Depends on step 8.

**As built (2026-12-25).**

- web-core `DropTarget` has the kind `page`; `dropAt` answers `hand` for it, whatever the pointer and Shift, so nothing is
  copied or moved and a finger is not asked. The view registers the page's place as a drop zone only when its plugin uses
  `frame.drop`; without it, a drop there is refused as before, as is one on a viewer.
- The outline is drawn on the frame by the frame layer (`FrameDesk.setDropOver`), as the page hides what is under it.
- Dropped files join `init.files` in memory until the page saves a state. What is dropped while the page loads is told right
  after `init`, and the SDK keeps it until the page listens.
- **Refused: files from the computer** and a drop on the page's tab header. The first have no path in fdash; the second can
  come when somebody misses it.

### Step 10: detaching, with a page load (L)

**Goal.** "Move to a new window" and "Attach back" in the tab menu, in the browser and in Electron.

```ts
export interface WindowHost {
  open(tab: DetachedTab, place: WindowPlace | null): Promise<Result<DetachedWindow, WindowError>>;
  onClosed(listener: (tabId: string) => void): () => void;
  onAttach(listener: (tab: DetachedTab) => void): () => void;
}
export interface DetachedTab {
  readonly id: string;
  readonly kind: string;
  readonly dataVersion: number;
  readonly data: JsonValue;
}
```

**The design (2026-12-25).** Where it differs from the sketch above or from ADR-0038 section 4, this holds.

- **Entry.** `window.html` with `src/window.tsx`: the providers of the app (taken out of `App` into one component both
  use), a `WorkspaceStore` that holds one tab, the frame layer, `useTabPages`, and what the tab's kind draws over a
  whole window (`TabContent.Window`). There is no shell: no strip, panels, menus, action bar or jobs. The kind says
  whether its tabs can be detached (`detachable`): only `viewer` for now.
- **Codec.** The tab travels as the kind's own `StoredKind` (`encodeKind`, `decodeKind`), the form of the stored
  workspace, view state included. The place it came from stays with the main window.
- **Messages.** A `BroadcastChannel` in the browser and in Electron, where it works between `fdash:` pages too (tried on
  Linux), so one adapter serves both and the main process carries no tab. Every message names the window's random id and
  is a schema in `contracts`: from the window `ready`, `shown`, `changed` (its tab now) and `attach`; to it `tab`, `full`
  and `close`. A side ignores a message it does not know, so more can be added.
- **Who owns the tab.** The main window until the new one says `shown`; until then the tab stays in its strip. If that takes
  more than 15 s, the window is closed and the tab stays. After `shown` the main window still owns the truth: it moves the
  tab from the strip into a list `detached` of the workspace, with its last place, and the window only reports changes
  (`changed`). The list is stored with the workspace. A pop-up the browser blocks leaves the tab where it is, and the
  status line says so.
- **The detached window closes** (Escape, the system's button): the tab is closed, a locked one goes back
  to its panel. The main window sees it by the window's handle (`closed`), so a reload of the detached window does not
  count: it says `ready` again and gets the copy. The tab is closed only when the main window is still there a second
  later; when it goes too, the browser or the app is quitting, and the tab stays.
- **Attach back** is a button in the header, as the window has no tab menu: `attach`, the tab goes back to its place, or to
  the end of a panel that changed meanwhile, and the window closes. A full panel says so and the window stays.
- **The main window closes or reloads:** it closes its windows, and at its next start the tabs in `detached` are tabs again.
  One rule for the browser and Electron. ADR-0038 wants Electron to reopen the windows (section 4 below, point 9).
- **A crash.** Of the main window: the detached ones live on. The next main window takes the tabs of `detached` back and
  tells their windows to `close`. Of a detached window: its page is gone but the window is still there; reloaded, it gets
  its tab from the main window again.
- **What the page asks of the shell.** A plugin's command and "open this folder" need plans, dialogs and jobs, which the
  window does not have. Both calls are refused with `UNSUPPORTED` and a message for the user: attach the tab back to use
  this. The page can see that it is detached and hide such buttons (`page.detached`, documented in `docs/plugins.md`).
  `showMessage` is a line in the window itself. "Open with another viewer" is not offered.
- **Keys.** Escape closes the window. F3 does nothing. Copy and page keys belong to the page as before.
- **The phone.** The command does not exist on touch layouts; web-core decides it with the kind and with what the platform
  can do.
- **Electron.** The app's page opens the window by `window.open` too, so both share one renderer process and a crash takes
  both; the tab is back at the next load. `setWindowOpenHandler` allows exactly
  `fdash://app/window.html`, with the same options as the main window (preload, sandbox, isolation, title bar), and gives
  the new window the same guards (links outside, no navigation). The permission policy is the session's, so it holds. Each
  window asks for its own channel to the core, which serves several already. A second start of the app must raise the
  main window, not the first one of the list.
- **Size.** The last size of a detached window is kept on the device; where it opens is left to the system.
- **The place is reserved.** A detached tab counts in its panel, so a panel cannot fill up behind it. Only undoing a tab
  set can still leave no room: then the window says so.
- **Two windows of the app** share the stored workspace, so the second one finds the tab in it and tells the window to
  `close`. The window asks its owner first (`ready`) and stays when that answers.

**Tests.** In web-core with an in-memory `WindowHost` and a fake clock: the hand-over, no `shown` in time, every way of
closing, a crash of each side, a full panel. E2e in Chromium with two pages; Electron in the Linux container.

### Step 11: live moves, tearing off, attaching by drag (L, Electron)

Only after the spike of section 5.1 and the owner's decision there.

### Order and what can stop

Steps 1 to 5 belong together and are done in this order. After step 5 the owner tries it. 6 and 7 are independent of
each other. 8 needs 4 and 5. 10 needs 6. Shelve waits for 8 and 9.

## 3. Questions

**For the owner** marks those worth asking. All others are decided here and easy to change.

### 3.1 Where does a viewer open? (decided by the owner, 2026-12-25)

- (a) Same panel, right behind the tab it came from, and shown. The list it came from is hidden, as today.
- (b) In the other panel, like a preview. The list stays visible, but a tab of the other panel is covered, and F5 loses
  its target folder.
- (c) At the end of the strip, as a new tab today. With many tabs it is far from where the user was.

**Choice: (b)**, the owner's decision after (a) had been built. In detail:

- The viewer opens at the end of the panel opposite the tab it came from, shown and active. In the single layout it
  opens right behind that tab, as there is no other panel to see. Pages of plugins do the same: `openBeside`
  (`tab-kinds/open-beside.ts`) is the one place that says so.
- Escape, Close and Back go back to the list, and the other panel shows the tab again that the viewer covered. Each panel
  knows the order in which its tabs were shown (`shownBefore`), also after a reload.
- F3 goes back to the list and leaves the viewer open, so it stays in view beside the list.
- While a viewer is shown opposite, F5 and F6 ask for the target. When the other panel is full, the status line says so
  and nothing opens (3.17); the viewer never goes to the list's own panel instead.
- Dragging the tab, or Alt+Shift+M, brings it to the list's panel without a reload.

### 3.2 Half the window instead of all of it (for the owner)

- (a) Always in the panel. A picture or a PDF gets half the size it has today.
- (b) In the panel, with a **Full window** button and command; the device remembers the last choice.
- (c) Always full window with the tab strip above. Two panels then stop making sense while a viewer is shown.

**Choice: (a)**, the owner's decision of 2026-12-25 after (b) had been built, as a window of its own (step 8) gives more
room than the panel does:

- The full window form is gone on every input: its button, commands, device setting and all that kept what it covered
  out of reach. Touch has no form of its own instead: the single layout gives a viewer the whole width anyway, and on
  a tablet with two panels a picture stays in its panel.
- The header is the same everywhere: the name, **Open with another viewer** when there is one, and **Move to a new
  window** where windows are offered. It has no X: the tab has one, and Escape and Back close the viewer too.
- In a window of its own the header has only **Attach back**; the window has the system's X.

### 3.3 Escape and F3 (for the owner)

The owner's words in the ADR: F3 or Escape back to the tab it came from. They leave open whether the viewer stays open.

- (a) Both close it. Nothing piles up, but several viewers at once are only reached by clicking tabs.
- (b) Both leave it open. Twenty looked at pictures are twenty tabs.
- (c) Escape closes, F3 leaves it open. F3 on the same file shows the same tab again, so F3 switches between the file
  and its viewer.

**Choice: (c).** On a locked viewer Escape only goes back. If the opener is gone, the usual neighbour is shown,
and with no other tab the usual new home tab. Alt+W and the X close, as for every tab. Back of the browser or the
phone does what Escape does.

**Rules for Back** (review of 2026-12-25, built in step 5):

- After a reload the viewer takes over the back entry the browser still holds. It never adds a second one.
- An entry is never added as the result of a Back press or at the start, only when the user does something: opens or
  activates a viewer. Chrome may skip entries that a page added without a user action **(unverified)**, and Playwright's
  `goBack()` may not show it. **Check by hand** in Chrome on Android and on the desktop, after step 5.
- Back on a locked viewer uses its entry up. It is set again when the user activates a viewer. Tests: two locked viewers
  (A, B, then out), and a locked viewer that is the only tab of its panel.
- Opening a viewer adds an entry, so it cuts off the browser's Forward entries, as a folder change does.

### 3.4 The same file twice

**Choice:** one tab per viewer and file across both panels; opening it again shows that tab. "Duplicate tab" makes a second one on
purpose. The alternative, always a new tab, fills the strip.

### 3.5 Another viewer for the open file

"Open with another viewer" replaces the viewer in the same tab, as today. The view state is dropped, as it belongs to
the old page.

### 3.6 A renamed, moved or deleted file

- (a) Follow the file. The app would need to know old and new path of every change; a change from outside is only seen
  as "gone" and "new".
- (b) Keep the path. The open page keeps what it has loaded. When the tab is shown or loaded again and the file is not
  there, the content says so and offers Close and Show folder.
- (c) Close the tab. The user loses what they were reading.

**Choice: (b).** Following a rename made in fdash itself can be added later in one place. A changed file is not loaded
again by itself; Alt+R does it and keeps the position.

### 3.7 A file inside an archive

The viewer counts in `mountsInUse`, so the archive stays open. If it closes all the same (plugin disabled, archive
changed), a folder tab goes to the archive's folder; a viewer has nowhere to go and shows "file not there" (3.6).

### 3.8 Locked viewers

Locked means it cannot be closed by accident, as for a folder. Next and previous still work: the page steps by itself
and fdash is only told. The alternative, refusing the step, would leave the tab's name wrong.

### 3.9 How many live frames

Shown frames always live. Hidden ones up to a limit, the longest unused goes first. **Choice:** 4 hidden on fine input,
1 on coarse input. These numbers are guesses **(unverified)**; step 5 measures a frame of each viewer and sets them.
What is lost beyond the limit: before step 6 the position; after it only what the page does not save, such as selected
text. The tab always stays. A setting is not offered; the number is a detail the user cannot judge.

### 3.10 The warm page's default (settled: step 7 is dropped, there is no setting)

- Off: no cost, every open loads the page.
- On: the next open is faster; one hidden page per viewer used, for the time set.

**Choice: 5 minutes on fine input, off on coarse input.** To be confirmed by the measurement of step 7. The gain is
largest for pdf **(unverified)**.

### 3.11 The phone

- A swipe over the page belongs to the page (the image viewer uses it for next and previous). The user leaves with
  Back, with X, or by the tab strip. The alternative, that the SDK hands swipes over, needs a rule which of the two wins.
  Not now.
- The path row and the action bar are hidden, so the page is almost as large as today.
- Pull to refresh and the drawer's edge swipe do not work over the page. The drawer opens from its button
  in a folder's path row, so after leaving the viewer (a keyboard opens it with Alt+B from the viewer's header).

### 3.12 Focus and screen readers

- Opening a viewer puts the focus in its page, as today. Switching to a viewer with the keyboard too; with the mouse on
  the tab, the focus stays on the tab.
- With two panels Tab and Shift+Tab in a viewer switch panels, and Alt+F10 goes to the buttons (owner, 2026-12-25). What
  follows is for one panel and for a window of its own.
- The iframe is not next to its header in the document. So Tab order is made by hand: a focusable stop in the slot
  hands the focus to the page, and `focus.leave` returns it to the header: to its last button, or to its heading where it has none.
- The slot names the frame with `aria-owns`. Whether screen readers follow it into an iframe is **(unverified)**; if
  not, the frame's own title and the header's name still say what it is.
- Hidden frames are `visibility: hidden` and `inert`, so neither the focus nor a screen reader finds them.
- A focus that enters the page makes its panel the active one.

### 3.13 What a reload restores

All viewer tabs with file, lock, opener and (step 6) state. Only the shown ones load. A viewer of a plugin that is off or gone stays as a tab and says so,
with Open with; it works again when the plugin is back.

### 3.14 The header without a window

In a panel it is an ordinary row: no window buttons above it, no dragging of the window. In a window of
its own it is the title bar (ui-kit `window-region.ts`).

### 3.15 Next and previous file

The page steps and reports the file (`viewer.showing`), as today. The tab's name and data follow, and so does the
opener's cursor. If another tab already shows that file, both stay. No commands of fdash for next and previous now: only
the image viewer has the idea, and fdash does not know the page's order.

### 3.16 Tab sets, duplicate, move, close others

- Tab sets leave viewers out. Opening a set replaces unlocked viewers like unlocked folders; Undo brings them back.
- Duplicate and copy to the other panel copy data and state; the copy loads its page. Moving keeps the live page.
- Close others and Close all treat viewers like every tab.
- New tab from a viewer opens its folder.

### 3.17 A full panel

A panel holds 50 tabs (`MAX_TABS_PER_PANEL`). **Choice:** the status line says so, as when moving a tab, and nothing
opens. The alternative, to close an old viewer by itself, surprises.

### 3.18 File commands in a viewer (for the owner)

F5, F6 or F8 on the viewed file would be useful. **Choice:** not in this work: they are off in a viewer, and Download is in
its Open with dialog. Wrong targets are worse than a missing shortcut. It can come later as "targets of a kind".

### 3.19 The address

It stays the folder of the file. A link that opens a viewer directly is a separate wish and not planned.

## 4. Proposed changes to ADR-0038

Written into the ADR as its amendment of 2026-12-25; the status is `Accepted`. The reasons in full:

1. **Warm page.** "Its content cleared" and "handed to it (`init` again)" do not fit: the SDK takes one `init`, fdash
   cannot clear a page, and settings and language are read only at the start. Instead the warm page is a fresh copy that
   waits for its first `init`. `file.show` with `onFile` would be the other way, but every plugin would have to support
   it, and rest of the old file could stay. The owner said that no warm page is prepared in the background while a
   viewer is still open; that stays true, as it is loaded only when the last one closes. **The owner should know** that
   closing a viewer now causes one hidden page load.
2. **The frame host is not unchanged.** It gets its file in `start()`, not in the constructor.
3. **Rectangles.** A `ResizeObserver` alone is not enough (step 4). On the phone frames are hidden while paging.
4. **When clause.** The keys are plain names, so `tab.kind` is not possible, and a list of kinds in commands is what
   the ADR wants to avoid. The key is `hasListing`. `TabParts` gets `listing`; `bookmarks` is dropped, as it is a module
   that hangs on the path row.
5. **The tab's data.** Not all of it is stored: the codec leaves out history and selection of a folder.
6. **New in a kind:** `folder`, `paths` and `keys`.
7. **The order.** The full window form becomes a region before the layer exists, otherwise the layer is unreachable
   behind a modal dialog. The view state comes after the viewer kind, not with it.
8. **Live moves in Electron.** The spike moved a `WebContentsView`, but plugin pages in the app are iframes, and an
   iframe cannot become a view without loading again. The ADR does not say that the desktop app needs another kind of
   frame layer for this (5.1).

9. **Windows after a restart (proposed, for the owner).** The ADR says that after a reload a web build returns detached
   tabs to the main window and Electron reopens their windows. Proposed for both: when the main window closes or reloads,
   its detached windows close too, and their tabs are tabs again at its next start. It is one rule and no window is left
   without the app. The ADR also says that either window survives the closing of the other; the detached one would not.

## 5. Risks and early checks

### 5.1 Moving a live page between Electron windows (for the owner)

What is known: on Linux with X11 a view moved between windows without a reload (`spikes/electron/README.md` section 3).
Windows and macOS were not tried. What the spike did not look at: a view lies **above** all that the window's page
draws. Menus, dialogs, the insertion marker of a tab drag and the drop outline would be hidden behind a plugin page.

- (a) All plugin pages are views in the desktop app from the start. Live moves work. Menus and dialogs over a page need
  a trick: hide the view and show a picture of it meanwhile, or draw menus in a view of their own. The desktop app and
  the browser get two different frame layers behind one port.
- (b) Pages stay iframes. Detaching loads the page again and restores the view state. One frame layer. This is not what
  the owner asked for (2026-12-22, no reload).
- (c) Pages stay iframes until the first detach, which loads once. From then on the page is a view and moves live.
  Menus over a detached page are few, as that window has none of the shell.

**Choice now:** nothing in steps 1 to 9 depends on it, only the frame layer stays behind one component. Step 10 does
(b). After the spike and with step 6 in hand the owner sees how a reload with a restored position feels and decides
between staying at (b), (c) and (a). My expectation is that (c) gives the most for its cost.

**The spike on Windows, not run, only when the owner does not use the machine:**

- A script `spikes/electron/windows-views.mjs` with its own data folder, `FDASH_NODE` set, its own core or no core at all.
  It never touches the installed app. It ends its processes by their ids, also after a failure.
- Two windows, one view with a page that has a counter, a text field, a scrolled list, a canvas with WebGL and a short
  looping video. The sandbox and preload are those of the app.
- Move it 20 times each way. After every move read: `performance.timeOrigin`, the counter, the text, the scroll
  position, that the WebGL context is not lost, the video's time, the renderer's process id, one `did-finish-load`
  in total, the time until the page sees its new size.
- Move it to a window on a screen with another scale, minimised, maximised, and with the title bar overlay on. Look for a
  black or old picture (`capturePage` of the view, not the screen).
- Focus: `webContents.focus()` after a move; real keys and an input method are typed by a person, five minutes.
- A menu of the app over the view: hide the view, show its picture; measure the time and look for a flash.
- The drag: does the tab still get `pointermove` outside the window, and does `screen.getCursorScreenPoint()` agree on
  two screens with different scales.
- What cannot run invisibly: focus, screens of different scale, the drag. The first part can run with windows that are
  not shown to the user, though a hidden window may not draw, so a pass there is not a full proof.
- Result: a table in `spikes/electron/README.md` and an amendment of ADR-0038.

### 5.2 Others

| Risk                                                                         | Early check                                                                                                                                                 |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Something moves an iframe after all, and the page reloads                    | Step 4: a test page with a counter; e2e checks it after every kind of tab action                                                                            |
| The page lags behind its slot when the split or window is resized            | Step 4: try it first with the pdf viewer; if it shows, set the rectangle in the same frame as the split                                                     |
| An iframe swallows a drag, or a menu does not close on a click into the page | Step 4: the shield; e2e: drag a tab across a viewer, open a menu and click the page                                                                         |
| Hidden pages keep working and cost processor time or memory                  | Step 5: `pnpm bench` does not cover it; measure five hidden viewers in Chromium's task manager and set the limits                                           |
| A file command hits an unseen row                                            | Step 3: closed before the second kind exists, with a test over all file commands                                                                            |
| The big mechanical step 2 collides with other work                           | Start it when no other branch changes `web-core`; helper first, shape second; merge at once                                                                 |
| Safari and Firefox treat hidden or `inert` frames differently                | Step 4: one try by hand in each; the automatic tests run only in Chromium                                                                                   |
| Two places for a kind (web-core and apps/web) drift apart                    | Step 3: the check that both lists hold the same ids                                                                                                         |
| Contract changes reach the Rust core                                         | Steps 3, 6, 8 and 9: `pnpm gen:rust-contracts` in the same commit (`when_keys.rs`, `frame_protocol.rs`, `manifest.rs`); only step 8 needs written Rust code |
| Branch `dev` moves on (removal of the Node core, 0.9.0)                      | Merge `dev` into this branch before each step; the removal does not touch `web-core` and `apps/web` but for a few texts                                     |

### 5.3 When this branch meets `dev`

- The Rust SDK there (`packages/fdash-plugin-sdk`: `Cargo.toml`, `src/bindings.rs`) and its plugins name version 0.5.0 of
  the interface, and both hosts accept only their own version; git reports no conflict. Raise them to 0.6.0 in that
  rebase, and add a test that no source names an `fdash:plugin@` version other than `PLUGIN_RUNTIME_VERSION` (history
  excepted).

## 6. Wording for the brief

`docs/brief.md` changes only with the owner's approval. When step 5 is merged:

- **8.7**, the sentence on `viewer.showing` ("so fdash updates the dialog's title"): "so fdash updates the name of the
  viewer's tab and puts the cursor of the tab it came from on that file".
- **8.7**, new item: "**Viewers are tabs** (ADR-0038). A viewer opens as a tab behind the tab it came from. Several can be
  open, they are restored with the workspace and are never part of a tab set. A page may save its view state (at most
  16 KiB) and gets it back when it is loaded again." The last sentence only with step 6.
- **11.4**, F3: "View: the default viewer (viewer plugins, 8.6), in a tab. In a viewer: back to the tab it came from, the
  viewer stays open". Escape: "In a viewer: close it, back to the tab it came from".
- **16**, backlog: take out what is done. The viewer page kept ready after it closes, with its setting "Keep closed
  viewers ready", is taken out as not worth it (step 7), if the owner agrees: the wish was theirs (2026-12-22).
- **8.1** (the table of a plugin's parts), **8.2** (the folder layout), **8.6** and the glossary: "side panel" becomes "page in a
  tab". In 8.6: "**Viewer pages**: `{ id, title, page, extensions?, mimeTypes?, mobile }` (8.7); viewers may also name file
  types (OQ-7). **Pages in tabs**: `{ id, title, page, mobile }`, opened by a command that names one (ADR-0038)."
- **8.7**, first sentence: "A plugin that needs its own UI in a slot (`viewer` for F3, matched by MIME type or extension;
  `tab`, a page of its own in a tab, opened by a command with the marked files) ships a plain HTML page ...".
