import type { Draft, TypedAt } from "@fdash-app/web-core";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/**
 * Where somebody types in a text field, which web-core needs when the text is for a record that is not here yet. When that comes the
 * field goes on as its field (`id` is another one), and the caret stands where it would have been.
 */
export function useTypedAt(options: {
  readonly control: RefObject<TextControl | null>;
  readonly id: string;
  readonly isMultiline: boolean;
  readonly draft: Draft | undefined;
}) {
  const { control, id, isMultiline, draft } = options;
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
  const drawn = useRef(id);
  const caret = draft?.caret;
  useLayoutEffect(() => {
    const field = control.current;
    if (drawn.current === id) return;
    drawn.current = id;
    if (field === null || field.ownerDocument.activeElement !== field) return;
    if (caret !== undefined) field.setSelectionRange(caret, caret);
    else if (isAll.current) field.select();
  }, [control, id, caret]);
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
      if (began === null || after === null) return undefined;
      return { from: began.at, caret: after, ...(began.isUndo ? { isUndo: true } : {}) };
    },
  };
}
