import { allowedInTextInput, chordOf, isTypingKey, type Keymap, type Platform } from "@fdash/web-core";
import { useEffect, useRef } from "react";

export interface KeyboardOptions {
  readonly platform: Platform;
  readonly keymap: Keymap;
  readonly run: (commandId: string) => void;
  /** A printable character typed in a file list: quick search. */
  readonly onType: (text: string) => void;
}

/**
 * The one key listener of the app (brief 11.4): a key press becomes a canonical chord on the
 * physical key, the keymap names the command, and the command runs. Bound keys never reach the
 * browser (F3, F5, F7 and friends have defaults there). Rules:
 * - dialogs handle their own keys, but a function key the app binds still never reaches the
 *   browser there (F5 would reload the page and lose what the dialog holds);
 * - in a text field only Escape is taken;
 * - on other controls (buttons, the path bar) plain keys such as Tab, Enter and Space keep their
 *   usual meaning; chords with Ctrl, Alt or Meta, function keys and Escape still work;
 * - typing letters in a file list is quick search.
 */
export function useKeyboard(options: KeyboardOptions): void {
  const latest = useRef(options);
  latest.current = options;
  const { platform } = options;

  useEffect(
    () =>
      platform.onKeyDown((event) => {
        if (event.defaultPrevented || event.isComposing) return;
        const chord = chordOf(event);
        if (chord === null) return;
        if (event.focus === "dialog") {
          if (/^F\d+$/.test(event.code) && latest.current.keymap.commandFor(chord) !== undefined) {
            event.preventDefault();
          }
          return;
        }
        if (event.focus === "text" && !allowedInTextInput(chord)) return;
        const inList = event.focus === "list" || event.focus === "page";
        const plain =
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          !/^F\d+$/.test(event.code) &&
          chord !== "Escape";
        if (!inList && plain) return;
        const commandId = latest.current.keymap.commandFor(chord);
        if (commandId !== undefined) {
          event.preventDefault();
          latest.current.run(commandId);
          return;
        }
        if (inList && isTypingKey(event)) {
          event.preventDefault();
          latest.current.onType(event.key);
        }
      }),
    [platform],
  );
}
