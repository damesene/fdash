/** Where something was typed: how far the text before it was chosen, and where the caret stood after it. */
export interface TypedAt {
  /** The first letter that was chosen, or where the caret stood. */
  readonly from: number;
  readonly caret: number;
  /** It was not typed: the user took back what was typed before. */
  readonly isUndo?: true;
}

/** A place in a text by the letters before it or behind it: who types at the end does so however long the text is. */
type Place = { readonly before: number } | { readonly behind: number };

/** What was done to a text. */
export interface TextEdit {
  readonly from: Place;
  readonly to: Place;
  readonly text: string;
}

/** What led from one text to the next. Without `at` nobody knows, so the new text takes the place of the old one. */
export function editOf(before: string, after: string, at: TypedAt | undefined): TextEdit {
  if (at === undefined) return { from: { before: 0 }, to: { behind: 0 }, text: after };
  // What stands behind the caret was there before.
  const to = Math.max(0, before.length - (after.length - at.caret));
  const most = Math.min(at.from, to, at.caret);
  let from = 0;
  while (from < most && before[from] === after[from]) from += 1;
  const behind = (index: number) => ({ behind: before.length - index });
  const isAtEnd = at.from >= before.length;
  // An emptied field is empty for the next record too, letter by letter or not.
  const isFromEnd = before === "" || (isAtEnd && from > 0);
  return {
    from: isFromEnd ? behind(from) : { before: from },
    to: to >= before.length ? behind(to) : { before: to },
    text: after.slice(from, at.caret),
  };
}

/** Does the same to another text. `caret`: where it stands after the last one. */
export function redone(
  edits: readonly TextEdit[],
  onto: string,
): { readonly text: string; readonly caret: number } {
  let [text, caret] = [onto, onto.length];
  for (const edit of edits) {
    const place = (one: Place) =>
      "before" in one ? Math.min(one.before, text.length) : Math.max(0, text.length - one.behind);
    const [from, to] = [place(edit.from), place(edit.to)];
    caret = from + edit.text.length;
    text = text.slice(0, from) + edit.text + text.slice(Math.max(from, to));
  }
  return { text, caret };
}

/** What is left of edits after an undo that led back to `text`; `stood`: what stood in the field before each. `undefined`: that never did. */
export function editsUntil(
  edits: readonly TextEdit[],
  stood: readonly string[],
  text: string,
): readonly TextEdit[] | undefined {
  const at = stood.lastIndexOf(text);
  return at < 0 ? undefined : edits.slice(0, at);
}
