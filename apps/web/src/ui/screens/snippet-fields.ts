import type { TypedAt } from "@fdash-app/web-core";

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/** The fields of a screen that snippets are written into: the one the user was in last, else the first. */
export class SnippetFields {
  readonly #fields = new Map<string, TextControl>();
  #last: string | undefined;

  /** The control of a field, `null` when it is gone. */
  set(id: string, control: TextControl | null): void {
    if (control === null) this.#fields.delete(id);
    else this.#fields.set(id, control);
  }

  entered(id: string): void {
    this.#last = id;
  }

  target(): { readonly id: string; readonly control: TextControl } | undefined {
    const [first] = this.#fields.keys();
    const id = this.#last !== undefined && this.#fields.has(this.#last) ? this.#last : first;
    const control = id === undefined ? undefined : this.#fields.get(id);
    return id === undefined || control === undefined ? undefined : { id, control };
  }
}

/** Puts a text where the caret is and leaves the caret behind it. `change` takes the new value of the field. */
export function insertAtCaret(
  control: TextControl,
  text: string,
  change: (value: string, at: TypedAt) => void,
): void {
  const { value } = control;
  const from = control.selectionStart ?? value.length;
  const to = control.selectionEnd ?? from;
  change(value.slice(0, from) + text + value.slice(to), { from, caret: from + text.length });
  control.focus();
  control.setSelectionRange(from + text.length, from + text.length);
}
