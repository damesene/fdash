export type DraftValue = string | boolean;

/** Why a text is not told to the plugin; the user interface says it in the user's language. */
export type DraftProblem =
  | { readonly kind: "required" }
  | { readonly kind: "number" }
  | { readonly kind: "min" | "max"; readonly limit: number }
  /** Longer than fdash takes to a plugin. */
  | { readonly kind: "long"; readonly limit: number };

/** What the user typed and the plugin has not confirmed: it is what the field shows. */
export interface Draft {
  readonly value: DraftValue;
  readonly problem?: DraftProblem;
  /** It stands in a cell; otherwise in the field it is kept by. */
  readonly cell?: ScreenCellPlace;
  /** Where the caret belongs, when fdash itself wrote the text into the field. */
  readonly caret?: number;
}

/** A cell by the keys of its row and column. */
export interface ScreenCellPlace {
  readonly table: string;
  readonly row: string;
  readonly column: string;
}

type NumberRules = Partial<Record<"min" | "max", number | undefined>> & {
  readonly kind?: string | undefined;
  readonly required?: boolean | undefined;
};

/** What is wrong with a text typed into a field or a cell (`limit`: how long one there may be). */
export const textProblem = (rules: NumberRules, typed: string, limit: number): DraftProblem | undefined =>
  typed.length > limit ? { kind: "long", limit } : numberProblem(rules, typed);

/** What is wrong with a text typed into a field or cell for numbers; other ones take any text. */
function numberProblem({ kind, min, max, required }: NumberRules, typed: string): DraftProblem | undefined {
  if (kind !== "number") return undefined;
  const text = typed.trim();
  if (text === "") return required === true ? { kind: "required" } : undefined;
  const number = Number(text);
  if (!Number.isFinite(number)) return { kind: "number" };
  if (typeof min === "number" && number < min) return { kind: "min", limit: min };
  if (typeof max === "number" && number > max) return { kind: "max", limit: max };
  return undefined;
}

/** Names a cell among the drafts; elements are named by their id alone. */
export const cellKey = ({ table, row, column }: ScreenCellPlace): string =>
  JSON.stringify([table, row, column]);
