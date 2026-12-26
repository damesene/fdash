import { type NumberRange, toNumber } from "./numbers.ts";
import { type Describer, describe, type Handled, keyed, type Part, type PartOptions } from "./part.ts";
import { defined, flag } from "./wire.ts";

export interface FieldOptions extends PartOptions {
  /** A line below the field. */
  readonly info?: string | undefined;
  /** What is wrong with the value; it takes the place of `info`. */
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
}

export interface TextFieldOptions extends FieldOptions {
  readonly placeholder?: string | undefined;
  /** The field stands for several things with different values. Give an empty `value`; the handler runs only when something was typed. */
  readonly mixed?: boolean | undefined;
  /** Values the user may take, such as those that are there already; any other one counts too. */
  readonly suggestions?: readonly string[] | undefined;
  /** It takes several lines and grows with them. */
  readonly multiline?: boolean | undefined;
  /** `code` for templates and patterns, `search` for a filter. */
  readonly kind?: "code" | "search" | undefined;
  readonly maxLength?: number | undefined;
  /** Enter. Without it Enter presses the primary button of the same part. */
  readonly onSubmit?: (() => Handled) | undefined;
  /** It gets the focus when it appears. */
  readonly autoFocus?: boolean | undefined;
  /** `ui.snippets` write into it, between these texts: `{ before: "{{ ", after: " }}" }`. */
  readonly snippets?: { readonly before: string; readonly after: string } | undefined;
}

/** What a handler threw stands at its field, unless the author says there what is wrong. */
function common(
  id: string,
  to: Describer,
  label: string,
  value: string,
  { info, error, disabled }: FieldOptions,
) {
  const refusal = to.refusal(label, value, id);
  return { info, error: error ?? refusal, refused: flag(refusal !== undefined), disabled: flag(disabled) };
}

export const textField = (
  label: string,
  value: string,
  onChange: (typed: string) => Handled,
  options: TextFieldOptions = {},
): Part<"textField"> => ({
  type: "textField",
  ...keyed(options),
  [describe]: (id, to) => {
    const { placeholder, mixed, suggestions, multiline, kind, maxLength, onSubmit, autoFocus, snippets } =
      options;
    const own = defined({
      ...common(id, to, label, value, options),
      placeholder,
      mixed: flag(mixed),
      suggestions: suggestions && [...suggestions],
      multiline: flag(multiline),
      kind,
      maxLength,
      submits: flag(onSubmit !== undefined),
      autoFocus: flag(autoFocus),
      snippets,
    });
    to.add({ type: "textField", id, label, value, ...own });
    to.listen(id, "change", ({ value: typed }) => onChange(String(typed)));
    if (onSubmit !== undefined) to.listen(id, "submit", onSubmit);
  },
});

type NumberFieldOptions = FieldOptions & NumberRange & Pick<TextFieldOptions, "mixed">;

/**
 * Its handler only gets numbers, and `undefined` when the field was emptied; with `required: true` that is refused. What
 * is no number, or out of `min` and `max`, is refused at the field too.
 */
export function numberField<Required extends boolean = false>(
  label: string,
  value: number | undefined,
  onChange: (typed: Required extends true ? number : number | undefined) => Handled,
  options: NumberFieldOptions & { readonly required?: Required } = {},
): Part<"textField"> {
  return {
    type: "textField",
    ...keyed(options),
    [describe]: (id, to) => {
      const { min, max, required, mixed } = options;
      const text = String(value ?? "");
      const own = defined({
        ...common(id, to, label, text, options),
        min,
        max,
        required: flag(required),
        mixed: flag(mixed),
      });
      to.add({ type: "textField", id, label, value: text, kind: "number", ...own });
      // `required` says which numbers it takes.
      const onNumber = onChange as (typed: number | undefined) => Handled;
      to.listen(id, "change", ({ value: typed }) => toNumber(typed, options, onNumber));
    },
  };
}

export const checkbox = (
  label: string,
  value: boolean,
  onChange: (checked: boolean) => Handled,
  options: FieldOptions = {},
): Part<"checkbox"> => ({
  type: "checkbox",
  ...keyed(options),
  [describe]: (id, to) => {
    to.add({ type: "checkbox", id, label, value, ...defined(common(id, to, label, String(value), options)) });
    to.listen(id, "change", ({ value: checked }) => onChange(checked === true));
  },
});

/** One of `choices`, which has the label of each: `{ all: "All", late: "Late ones" }`. */
export const select = <const Choice extends string>(
  label: string,
  value: NoInfer<Choice> | undefined,
  choices: Readonly<Record<Choice, string>>,
  onChange: (choice: NoInfer<Choice>) => Handled,
  options: FieldOptions = {},
): Part<"select"> => ({
  type: "select",
  ...keyed(options),
  [describe]: (id, to) => {
    const offered = Object.entries<string>(choices).map(([key, name]) => ({ key, label: name }));
    to.add({
      type: "select",
      id,
      label,
      value: value ?? "",
      options: offered,
      ...defined(common(id, to, label, value ?? "", options)),
    });
    to.listen(id, "change", ({ value: chosen }) => {
      const isOffered = typeof chosen === "string" && Object.hasOwn(choices, chosen);
      return isOffered ? onChange(chosen as Choice) : undefined;
    });
  },
});
