import { type KeyboardEvent, type SyntheticEvent, useId, useLayoutEffect, useRef } from "react";
import { cn } from "./cn.ts";

/** A selected part of the edited text: `start` inclusive, `end` exclusive (UTF-16 offsets). */
export interface NameRange {
  readonly start: number;
  readonly end: number;
}

export interface InlineNameEditorProps {
  /** The field's accessible name ("New name"). */
  readonly label: string;
  readonly value: string;
  /**
   * What the field selects: applied when the editor appears and whenever a new object is given
   * (the owner's answer to `onToggleRange`).
   */
  readonly range: NameRange;
  /** Why the name cannot be used: shown under the field, read out and named by the field. */
  readonly error?: string;
  /** The rename runs: the text is locked, Escape and leaving the field still cancel. */
  readonly busy?: boolean;
  readonly onChange: (value: string) => void;
  /** Enter. */
  readonly onSubmit: () => void;
  /** Escape, or the focus left the field for another part of the page. */
  readonly onCancel: () => void;
  /** F2 with the field's selection now: the owner answers with a new `range`. */
  readonly onToggleRange: (current: NameRange) => void;
}

/**
 * A one-line field that edits a name where it is shown (a file list row's name cell, Total
 * Commander style). It takes the focus when it appears. Enter submits, Escape and focus moving
 * elsewhere cancel, F2 asks to toggle the selection; Ctrl+A and every other editing key are the
 * browser's own. Keys and pointer events go no further than the field, so the list around it and
 * the app's shortcuts do not act on them (function keys never reach the browser: F5 would reload).
 */
export function InlineNameEditor(props: InlineNameEditorProps) {
  const input = useRef<HTMLInputElement | null>(null);
  const errorId = useId();
  const { range } = props;
  useLayoutEffect(() => {
    const element = input.current;
    if (element === null) return;
    if (element.ownerDocument.activeElement !== element) element.focus({ preventScroll: true });
    element.setSelectionRange(range.start, range.end);
  }, [range]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (props.busy !== true) props.onSubmit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      props.onCancel();
    } else if (/^F\d+$/.test(event.key)) {
      event.preventDefault();
      const element = event.currentTarget;
      if (event.key === "F2" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        props.onToggleRange({ start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 });
      }
    }
  };
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  return (
    <span className="relative flex min-w-0 flex-1 items-center">
      <input
        ref={input}
        type="text"
        aria-label={props.label}
        aria-invalid={props.error === undefined ? undefined : true}
        aria-describedby={props.error === undefined ? undefined : errorId}
        value={props.value}
        readOnly={props.busy === true}
        spellCheck={false}
        autoComplete="off"
        className={cn(
          // At least a 24 px target (WCAG 2.5.8), a little taller than the text in a compact row.
          "min-h-(--fd-target-min) w-full min-w-0 rounded-sm border border-accent bg-surface px-1 py-0 text-fg outline-none",
          "font-[inherit] text-[length:inherit] leading-tight select-text read-only:opacity-80",
          "aria-invalid:border-danger",
        )}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          // Another window or tab took the focus: the field gets it back on return.
          if (!event.currentTarget.ownerDocument.hasFocus()) return;
          props.onCancel();
        }}
        onPointerDown={stop}
        onPointerMove={stop}
        onPointerUp={stop}
        onClick={stop}
        onDoubleClick={stop}
      />
      {props.error === undefined ? null : (
        <span
          id={errorId}
          role="alert"
          className="absolute top-full left-0 z-10 w-max max-w-(--fd-dialog-width) rounded-sm border border-danger bg-surface px-2 whitespace-normal text-danger"
        >
          {props.error}
        </span>
      )}
    </span>
  );
}
