import { useEffect, useRef } from "react";
import { Button } from "./button.tsx";
import { Icon } from "./icons.tsx";

/** A key press as the recorder reports it (the fields of `KeyboardEvent` a chord is built from). */
export interface RecordedKey {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

export interface KeyRecorderProps {
  /** The button's name while idle ("Add shortcut"). */
  readonly label: string;
  /** What it shows while waiting for keys ("Press keys…"). */
  readonly recordingLabel: string;
  readonly recording: boolean;
  /** The button was pressed while idle. */
  readonly onStart: () => void;
  /** The button was pressed again or lost focus while waiting. */
  readonly onCancel: () => void;
  /** A key went down while waiting (modifiers alone too; the owner decides what a chord is). */
  readonly onKey: (key: RecordedKey) => void;
}

/**
 * A small button with a plus that records the next key chord (the keyboard shortcuts page). While it waits, every
 * key press goes to `onKey` and to nothing else: not to the page's shortcuts, not to the dialog
 * (Escape does not close it), not to the browser where it lets a page take the key (F5, Tab).
 */
export function KeyRecorder({
  label,
  recordingLabel,
  recording,
  onStart,
  onCancel,
  onKey,
}: KeyRecorderProps) {
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const element = button.current;
    const view = element?.ownerDocument.defaultView;
    if (!recording || element === null || view === null || view === undefined) return;
    element.focus();
    const take = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      const { code, key, ctrlKey, altKey, shiftKey, metaKey } = event;
      latest.current({ code, key, ctrlKey, altKey, shiftKey, metaKey });
    };
    // The capture phase on the window runs before every other key listener of the page.
    view.addEventListener("keydown", take, { capture: true });
    return () => view.removeEventListener("keydown", take, { capture: true });
  }, [recording]);
  return (
    <Button
      ref={button}
      size="sm"
      variant={recording ? "primary" : "default"}
      className={recording ? undefined : "aspect-square px-0"}
      aria-pressed={recording}
      {...(recording ? {} : { "aria-label": label, title: label })}
      onClick={recording ? onCancel : onStart}
      onBlur={recording ? onCancel : undefined}
    >
      {recording ? recordingLabel : <Icon name="add" className="size-(--fd-icon-size)" />}
    </Button>
  );
}
