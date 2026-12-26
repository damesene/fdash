/** Which numbers count. */
export interface NumberRange {
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

/**
 * The number somebody typed, `undefined` for an empty text. The user interface has checked it already; an error here
 * stands at the field all the same.
 */
function numberOf(typed: unknown, { min = -Infinity, max = Infinity }: NumberRange): number | undefined {
  const text = String(typed).trim();
  if (text === "") return undefined;
  const number = Number(text);
  if (!Number.isFinite(number)) throw new Error("Not a number");
  if (number < min) throw new Error(`At least ${min}`);
  if (number > max) throw new Error(`At most ${max}`);
  return number;
}

/** Hands on a number; an empty text only to a handler that takes one. */
export function toNumber<Answer>(
  typed: unknown,
  { required, ...range }: NumberRange & { readonly required?: boolean | undefined },
  onNumber: (typed: number | undefined) => Answer,
): Answer {
  const number = numberOf(typed, range);
  if (number === undefined && required) throw new Error("A number is needed");
  return onNumber(number);
}
