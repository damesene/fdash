import {
  activeTab,
  type Keymap,
  keyPressAction,
  type Platform,
  tabKeys,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useEffect, useRef } from "react";

export interface KeyboardOptions {
  readonly platform: Platform;
  readonly keymap: Keymap;
  readonly run: (commandId: string) => void;
  /** Whether a command can run now (a disabled panel switch leaves Tab to the browser). */
  readonly isEnabled: (commandId: string) => boolean;
  /** Its active tab may give keys another meaning (web-core `tabKeys`). */
  readonly workspace: WorkspaceState;
  /** A printable character typed in a file list that no key binds (type to filter, a module). */
  readonly onType: (text: string) => void;
}

/**
 * The one key listener of the app (brief 11.4): web-core decides what a press does
 * (`keyPressAction`: a command by chord or character, typed text, or nothing) and bound keys never
 * reach the browser (F3, F5, F7 and friends have defaults there).
 */
export function useKeyboard(options: KeyboardOptions): void {
  const latest = useRef(options);
  latest.current = options;
  const { platform } = options;

  useEffect(
    () =>
      platform.onKeyDown((event) => {
        const { keymap, workspace } = latest.current;
        const action = keyPressAction(
          event,
          keymap,
          latest.current.isEnabled,
          tabKeys(activeTab(workspace), keymap.chordsOf),
        );
        if (action.kind === "ignore") return;
        event.preventDefault();
        if (action.kind === "command") latest.current.run(action.commandId);
        else if (action.kind === "type") latest.current.onType(action.text);
      }),
    [platform],
  );
}
