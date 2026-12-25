# Tabs in windows of their own (ADR-0038)

Part of the [architecture overview](../architecture.md).

A viewer's tab can move to a window of its own ("Move to a new window" in the tab menu and
in the viewer's header, `tab.detach`) and back ("Attach back" in the window's header, `viewer.attach`, its only button). The page is loaded again in the other window and gets its view state.

- **Who may.** The kind says whether its tabs can have a window and what the app keeps of what that window reports
  (`TabKind.detached`): only `viewer`. The input decides whether windows are offered at all (`offersWindows`, not on
  touch), and the environment whether it opens any (`BrowseContext.detachTab`).
- **Who owns the tab.** Always the app's window. The tab stays in its strip until the new window says that it shows it, at
  most 15 s; then the reducer moves it to `WorkspaceState.detached` with its place (`workspace/tab-detach.ts`). Its
  place in the panel stays reserved (`canOpenTab`), so there is room when it comes back. The list is stored with the
  workspace, at once when a tab leaves or returns.
- **Messages.** Schemas in `contracts/src/windows/detached-window.ts`. From the window: `ready`, `shown`, `changed`,
  `attach`; to it: `tab`, `full`, `close`. A tab travels in the stored form of its kind. web-core `DetachedWindows` is the
  app's end, over the port `WindowHost`; `DetachedTabWindow` is the other end, over `WindowOwnerLink`. Both are in
  `apps/web/src/infrastructure/browser-windows.ts`: `window.open`, a `BroadcastChannel`, and a look at the window's
  handle twice a second, as nothing else tells that it was closed. A window counts as closed by the user only when the
  app's window is still there a second later (`CLOSED_AFTER_MS`): when the browser or the desktop app quits, all windows
  go in any order, and a tab too many at the next start is better than a lost one.
- **The window.** `window.html` with `src/window.tsx`: the app's providers, a workspace with one tab, and `DetachedShell`: what the kind
  draws over a window, the frame layer and a line for messages. No panels, menus, dialogs or jobs, so a page's
  `invokeCommand` and `openPath` are refused with `UNSUPPORTED`; the page knows from `init.detached`. Escape closes the
  window. Only the keys of the window's own commands are taken (`keymapOf`), so F5 loads it again in a browser. The
  desktop app has no menu and so no key that loads a window: F5 does nothing there. A window that gets no
  tab within 2 s says so and closes later, where the browser lets it. The service worker leaves `window.html` alone.

| What happens                               | The tab                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| The browser opens no window                | stays, and the status line says why; also when the window is closed early or stays silent       |
| The window is loaded again                 | is sent to it again (`ready`)                                                                   |
| The window is closed                       | is closed a second later; a locked one goes back to its panel                                   |
| The window cannot show it                  | stays, and the status line says so (another version of fdash)                                   |
| The app's window is closed or loaded again | is back in its panel, and the window closes (one rule for the browser and Electron)             |
| The app's window crashes                   | is back at the next start, which tells the window to close                                      |
| It comes back and both panels are full     | stays in `detached`, stored, and comes back at a later start                                    |
| A second window of the app is opened       | is also in that one's tabs, as all others are; the window stays, as its owner answers (`ready`) |

In Electron `setWindowOpenHandler` lets the app's page open `fdash://app/window.html#<id>` and nothing else, with the
options and guards of the main window (`app-window.ts`). When the main window is gone, so are the others.

Known limits, all rare and accepted:

- A second window of the app starts while the first is frozen for over 2 s: it takes the stored tab, the viewer's window
  gets no answer and closes, and the first window then drops its tab. The second one has it.
- Two windows of the app share one stored layout, and the last writer wins. When the second one saved it without the
  first one's detached tab and the first one crashes, no start knows the viewer's window any more: it stays open, and
  "Attach back" says that the main window does not answer.
- A tab that came back while both panels were full stays in the stored layout until the next start, and its place counts
  as taken: "New tab" is disabled one tab below the limit of its panel until then.
- Undoing a tab set does nothing when a panel held only the tab that is in a window by now.
