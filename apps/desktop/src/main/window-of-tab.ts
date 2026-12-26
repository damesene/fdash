/** What is needed of the main window: the event that it is gone. */
export interface MainWindow {
  once(event: "closed", listener: () => void): unknown;
}

/** What is needed of a window with a tab. */
export interface TabWindow {
  isDestroyed(): boolean;
  close(): void;
  readonly webContents: {
    on(event: "will-prevent-unload", listener: (event: { preventDefault(): void }) => void): unknown;
  };
}

/**
 * A window with a tab goes with the main one, however that went. Its page may ask to stay while something typed is on its way to a
 * plugin; that holds for the user's close, not once nobody owns the tab any more: such a window would stay for good.
 */
export function goesWithMain(main: MainWindow, tab: TabWindow): void {
  let isMainGone = false;
  main.once("closed", () => {
    isMainGone = true;
    if (!tab.isDestroyed()) tab.close();
  });
  tab.webContents.on("will-prevent-unload", (event) => {
    // Electron's meaning: the window closes in spite of its page.
    if (isMainGone) event.preventDefault();
  });
}
