# Tabs in windows of their own (ADR-0038)

Part of the [architecture overview](../architecture.md).

The tab of a viewer or of a plugin can move to a window of its own ("Move to a new window" in the tab menu and
in the tab's header, `tab.detach`) and back ("Attach back" in the window's header, `viewer.attach`, its only button). A page is loaded again in the
other window and gets its saved state; a described screen goes on where it was.

- **Who may.** The kind says whether its tabs can have a window and what the app keeps of what that window reports
  (`TabKind.detached`): `viewer` and `page`. The input decides whether windows are offered at all (`offersWindows`, not on
  touch), and the environment whether it opens any (`BrowseContext.detachTab`).
- **Who owns the tab.** Always the app's window. The tab stays in its strip until the new window says that it shows it, at
  most 15 s; then the reducer moves it to `WorkspaceState.detached` with its place (`workspace/tab-detach.ts`). Its
  place in the panel stays reserved (`canOpenTab`), so there is room when it comes back. The list is stored with the
  workspace, at once when a tab leaves or returns.
- **Messages.** Schemas in `contracts/src/windows/detached-window.ts`. From the window: `ready`, `shown`, `changed`,
  `jobs`, `attach`; to it: `soon` (the plugin is still asked), `tab`, `full`, `close`. The two that give the tab away, `tab` and
  `attach`, say `until` when they count: a window that was blocked passes over an older one, and the giver goes on only a while after
  that (15 s and 5 s more for `tab`, 2 s and 1 s more for `attach`). A withdrawal would wait behind the offer in the queue of the
  blocked window, and a confirmation could be late in the same way. Both windows read the same computer's clock. A tab travels in the stored form of its kind, with its luggage (below). web-core `DetachedWindows` is the
  app's end, over the port `WindowHost`; `DetachedTabWindow` is the other end, over `WindowOwnerLink`. Both are in
  `apps/web/src/infrastructure/browser-windows.ts`: `window.open`, a `BroadcastChannel`, and a look at the window's
  handle twice a second, as nothing else tells that it was closed. A window counts as closed by the user only when the
  app's window is still there a second later (`CLOSED_AFTER_MS`): when the browser or the desktop app quits, all windows
  go in any order, and a tab too many at the next start is better than a lost one.
- **The window.** `window.html` with `src/window.tsx`: the app's providers, a workspace with one tab, and `DetachedShell` with what the kind
  draws over a window, the frame layer and the parts of the shell that answer a plugin ("What the window has of the shell"). A page knows from
  `init.detached` where it is. Escape closes the window of a viewer; in a plugin's tab it is the plugin's, and Alt+W closes. Only the keys of the window's own commands are taken (`keymapOf`), so F5 loads it again in a browser. The
  desktop app has no menu and so no key that loads a window: F5 does nothing there. A window that gets no
  tab within 2 s says so and closes later, where the browser lets it. The service worker leaves `window.html` alone.

| What happens                               | The tab                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| The browser opens no window                | stays, and the status line says why; also when the window is closed early or stays silent       |
| The window is loaded again                 | is sent to it again (`ready`), with its jobs; a screen opens with what it saved                 |
| The plugin is busy for 10 s or not reached | stays, and the status line says so; the same for "Attach back"                                  |
| The window is closed                       | is closed a second later; a locked one goes back to its panel                                   |
| The window cannot show it                  | stays, and the status line says so (another version of fdash)                                   |
| The app's window is closed or loaded again | is back in its panel, and the window closes (one rule for the browser and Electron)             |
| The app's window crashes                   | is back at the next start, which tells the window to close                                      |
| It comes back and both panels are full     | stays in `detached`, stored, and comes back at a later start                                    |
| A second window of the app is opened       | is also in that one's tabs, as all others are; the window stays, as its owner answers (`ready`) |

## What goes along (amendment of 2026-12-26)

The luggage (`TabLuggage`, contracts `windows/tab-luggage.ts`) is what the window that shows a tab knows besides its data. web-core
`TabCarrier` packs it, `apps/web/src/features/windows/use-tab-carrier.ts` in both windows alike:

- **The session of a described screen** (`screen`). The core knows a session by its id and its user, not by its window, so the other window goes
  on with it. `OpenScreens.handOver` waits until the plugin has answered everything (`Leaving`) and no form, preview, question or answer to one is open or on its way (`OpenDialogs`), takes the focus out of a field of this screen, no other, so that what
  stands in a cell counts, ends the client here without ending the session, and gives away its id, the number of the last message and what only
  the user interface knows: refused texts, cursors, folded sections, closed panes, notices. The other window asks for the whole drawing (`repeat`).
  Until it says `shown`, or the app's window has the tab back, the old one can go on (`stay`). Meanwhile the screen takes no input (`moving`)
  and does not object to the closing of its window. A screen that is not drawn in the other window within 10 s of a reached core (`ARRIVING_MS`)
  is opened anew with the texts.
- **What was typed into a screen that has ended** (`screen.typed`): without a session its texts and notices travel alone. The next opening puts a
  text back where its place is still sure, and tells it in a notice otherwise.
- **Nothing that could be undone.** The fields of the other window are new to the browser, so an undo there reaches back to the move only, and never to
  the text of another record. When the tab stays after all, its fields forget the undo as well.
- **The places in its lists** (`places`): cursor and scroll place, as `RecentPlaces` keeps them for a tab that was behind another one.
- **Its jobs** (`jobs`): the tasks the tab started and the jobs of their plans (`TabJobs`), until the tab closes or the core lists the job no more. The window reports them with each change, so they come
  back also when it goes without a word.

## What the window has of the shell

`useDetachedTab` puts together the same parts as the app's window, with the same rules (ADR-0045):

| Part                                                                     | Which jobs or calls                                                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Forms, previews of plans, reports (`usePluginOutcomes`, `PluginDialogs`) | What this tab's plugin leads to. Only the user's press runs a plan, and Run waits a second                               |
| Questions (`JobQuestions`)                                               | Those of the tab's jobs. The app's window does not ask them by itself (`jobsElsewhere`), but still answers from its list |
| Jobs bar, cards and list (`DetachedJobs`)                                | The tab's jobs; it takes no room until there is one. The app's window lists all jobs as before, without cards for these  |
| Messages, the chooser of folders                                         | Its own                                                                                                                  |

A plan is decided once. An open preview closes with a message when its plan was started or discarded in another window or on another device
(`usePlanAnswered`). Should two still press Run, the core starts the plan once: the same choices get the same job, others are refused (ADR-0017).

What needs the panels, the menus or the settings is refused with `UNSUPPORTED`, and the user is told to attach the tab back (`noPanels`): `openPath`,
a command that opens a tab, and of a described screen `showFile` and `openSettings`. Feature modules do not run there, so Retry and "Clear finished"
are in the app's window; the job of a Retry belongs to the tab again. Nothing can be dragged from a list into the window.

| What happens                                  | The plugin's tab and its jobs                                                                                                                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user closes the window                    | The tab is closed. The core ends the session of a screen after 120 s without word. Jobs go on, and their questions show in the app's window                                                                                                        |
| The app's window is closed or loaded again    | The window closes, the tab is back and opens with what it saved. Jobs go on; the app's window asks for them                                                                                                                                        |
| The plugin is switched off                    | "This page cannot be shown" in the window, and a message there with each text that the plugin had not stored, also a refused one. It opens again with its saved state when the plugin is on again                                                  |
| fdash restarts, as for an update or a removal | The app's window is loaded again by itself, so the windows close and the tabs are back in their panel: in the new version with their saved state, or with "This page cannot be shown"                                                              |
| The same while fdash was not reached          | Nobody heard of the restart, so the window stays. The new version of the screen goes on with what was typed and refused; a page is loaded again with its saved state                                                                               |
| The connection is lost and comes back         | The window says "Connection lost, reconnecting". A screen takes what is typed and sends it later; a page stays as it is, and its calls to the core fail with `IO_ERROR` meanwhile. The browser asks before a window closes that has an unsent text |
| Two windows, also of one plugin               | Each has its own session, dialogs and jobs                                                                                                                                                                                                         |

In Electron `setWindowOpenHandler` lets the app's page open `fdash://app/window.html#<id>` and nothing else, with the
options and guards of the main window (`app-window.ts`). When the main window is gone, so are the others, also one whose page asks to
stay because of a text on its way (`window-of-tab.ts`).

Known limits, all rare and accepted:

- A second window of the app starts while the first is frozen for over 2 s: it takes the stored tab, the viewer's window
  gets no answer and closes, and the first window then drops its tab. The second one has it.
- Two windows of the app share one stored layout, and the last writer wins. When the second one saved it without the
  first one's detached tab and the first one crashes, no start knows the viewer's window any more: it stays open, and
  "Attach back" says that the main window does not answer.
- A tab that came back while both panels were full stays in the stored layout until the next start, and its place counts
  as taken: "New tab" is disabled one tab below the limit of its panel until then.
- A page that is loaded again, also by itself after a restart of fdash, forgets a text that the plugin refused, in a window as in a panel. It stood in
  its field with the reason.
- When the user stays in a window whose text could not be sent while the app's window was loaded again, the tab is back in the panel as well. "Attach
  back" says then that the main window does not answer; the text can be copied from the window.
- While a text is on its way to a slow plugin, a browser asks before it closes the window; the desktop app leaves it open without a word, as its
  main window. The next close works once the plugin has answered.
- The place of a splitter in a screen is stored per device; of two windows the last one wins.
- A job that a page's command started in the app's window, outside a task, stays with that window when the tab moves.
- Undoing a tab set does nothing when a panel held only the tab that is in a window by now.
