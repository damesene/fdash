import type { Draft, ScreenSession, TypedAt } from "@fdash-app/web-core";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/**
 * Where somebody types in a text field, which web-core needs when the text is for a record that is not here yet. When that comes the
 * field goes on as its field (`id` is another one), and the caret stands where it would have been. The browser would undo in it what was
 * done to the record before: only what is typed for this one may be undone, which web-core knows how to (`CameAlong`).
 */
export function useTypedAt(options: {
  readonly control: RefObject<TextControl | null>;
  readonly id: string;
  readonly isMultiline: boolean;
  readonly draft: Draft | undefined;
  /** The plugin's value. */
  readonly value: string;
  /** Who hears of what is typed; `undefined`: nobody now. */
  readonly typing: Pick<ScreenSession, "change"> | undefined;
}) {
  const { control, id, isMultiline, draft, value, typing } = options;
  const from = useRef<{ readonly at: number; readonly isUndo: boolean } | null>(null);
  const isAll = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a field of several lines is another control.
  useEffect(() => {
    const field = control.current;
    // React has no event for every kind of input that comes before it.
    const remember = (event: Event) => {
      const at = field?.selectionStart ?? null;
      const isUndo = event instanceof InputEvent && event.inputType === "historyUndo";
      from.current = at === null ? null : { at, isUndo };
    };
    field?.addEventListener("beforeinput", remember);
    return () => field?.removeEventListener("beforeinput", remember);
  }, [control, isMultiline]);
  /** The text of the field where something typed before it came along. */
  const own = useRef<string | undefined>(undefined);
  const drawn = useRef(id);
  const caret = draft?.caret;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the value as it is when the field becomes another one.
  useLayoutEffect(() => {
    const field = control.current;
    if (drawn.current === id) return;
    drawn.current = id;
    own.current = caret === undefined ? undefined : value;
    if (field !== null && caret === undefined) forgetUndo(field);
    if (field === null || field.ownerDocument.activeElement !== field) return;
    if (caret !== undefined) field.setSelectionRange(caret, caret);
    else if (isAll.current) field.select();
  }, [control, id, caret]);
  const heard = useRef(typing);
  useLayoutEffect(() => {
    const before = heard.current;
    if (typing === undefined || typing === before) return;
    heard.current = typing;
    // Another session, after a crash or a move to a window that did not take the tab, does not know what came along.
    own.current = undefined;
    if (control.current !== null && before !== undefined) forgetUndo(control.current);
  }, [control, typing]);
  return {
    onSelect: ({ currentTarget }: { readonly currentTarget: TextControl }) => {
      const { selectionStart, selectionEnd, value } = currentTarget;
      isAll.current = value !== "" && selectionStart === 0 && selectionEnd === value.length;
    },
    /** Where the change was made that was just heard of; `undefined` when nobody can say. */
    typedAt: (field: TextControl): TypedAt | undefined => {
      const began = from.current;
      from.current = null;
      isAll.current = false;
      // After an undo what came back is chosen, and the caret stands behind it.
      const { selectionEnd: after } = field;
      if (began?.isUndo === true && field.value === own.current) forgetUndo(field);
      if (began === null || after === null) return undefined;
      return { from: began.at, caret: after, ...(began.isUndo ? { isUndo: true } : {}) };
    },
  };
}

/** A browser has no other way to forget what it could undo in a field than a new text. */
function forgetUndo(field: TextControl): void {
  const { value, selectionStart, selectionEnd } = field;
  field.value = `${value} `;
  field.value = value;
  if (selectionStart !== null) field.setSelectionRange(selectionStart, selectionEnd);
}
