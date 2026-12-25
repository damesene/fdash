# Tabs in windows of their own (ADR-0038)

Part of the [architecture overview](../architecture.md).

A viewer's tab can move to a window of its own ("Move to a new window" in the tab menu, `tab.detach`) and back ("Attach
back" in the window's header, `viewer.attach`). The page is loaded again in the other window and gets its view state.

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
  handle twice a second, as nothing else tells that it was closed.
- **The window.** `window.html` with `src/window.tsx`: the app's providers, a workspace with one tab, and `DetachedShell`: what the kind
  draws over a window, the frame layer and a line for messages. No panels, menus, dialogs or jobs, so a page's
  `invokeCommand` and `openPath` are refused with `UNSUPPORTED`; the page knows from `init.detached`. Escape closes the
  window. The service worker leaves `window.html` alone.

| What happens                               | The tab                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| The browser opens no window                | stays, and the status line says why; also when the window is closed early or stays silent       |
| The window is loaded again                 | is sent to it again (`ready`)                                                                   |
| The window is closed                       | is closed; a locked one goes back to its panel                                                  |
| The app's window is closed or loaded again | is back in its panel, and the window closes (one rule for the browser and Electron)             |
| The app's window crashes                   | is back at the next start, which tells the window to close                                      |
| A second window of the app is opened       | is also in that one's tabs, as all others are; the window stays, as its owner answers (`ready`) |

In Electron `setWindowOpenHandler` lets the app's page open `fdash://app/window.html#<id>` and nothing else, with the
options and guards of the main window (`app-window.ts`). When the main window is gone, so are the others.
