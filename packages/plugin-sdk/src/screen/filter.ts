import type { ScreenTone } from "@fdash-app/contracts";
import { describe, type Handled, keyed, type Part, type PartOptions } from "./part.ts";
import { defined, flag } from "./wire.ts";

/** One of the choices of a filter. */
export interface FilterChoice {
  readonly label: string;
  readonly count?: number | undefined;
  readonly tone?: ScreenTone | undefined;
}

export interface FilterOptions extends PartOptions {
  readonly disabled?: boolean | undefined;
}

/**
 * A few choices that all show, with how much there is of each: `{ all: "All", late: { label: "Late", count: 3 } }`. For more than
 * seven take `ui.select`.
 */
export const filter = <const Choice extends string>(
  label: string,
  value: NoInfer<Choice>,
  choices: Readonly<Record<Choice, string | FilterChoice>>,
  onChange: (choice: NoInfer<Choice>) => Handled,
  options: FilterOptions = {},
): Part<"filter"> => ({
  type: "filter",
  ...keyed(options),
  [describe]: (id, to) => {
    const offered = Object.entries<string | FilterChoice>(choices).map(([key, choice]) => {
      if (typeof choice === "string") return { key, label: choice };
      return { key, label: choice.label, ...defined({ count: choice.count, tone: choice.tone }) };
    });
    to.add({
      type: "filter",
      id,
      label,
      value,
      options: offered,
      ...defined({ disabled: flag(options.disabled) }),
    });
    to.listen(id, "change", ({ value: chosen }) => {
      const isOffered = typeof chosen === "string" && Object.hasOwn(choices, chosen);
      return isOffered ? onChange(chosen as Choice) : undefined;
    });
  },
});
