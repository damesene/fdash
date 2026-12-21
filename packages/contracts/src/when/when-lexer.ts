/**
 * Tokens of a when clause (brief 8.6, ADR-0025). The language is documented in `when-parser.ts`.
 * Pure and total: every input yields tokens or one error with its position.
 */

export type WhenToken =
  | { readonly kind: "identifier"; readonly name: string; readonly position: number }
  | { readonly kind: "string"; readonly value: string; readonly position: number }
  | { readonly kind: "number"; readonly value: number; readonly position: number }
  | { readonly kind: "boolean"; readonly value: boolean; readonly position: number }
  | { readonly kind: "operator"; readonly operator: WhenOperator; readonly position: number }
  | { readonly kind: "end"; readonly position: number };

export type WhenOperator =
  "==" | "!=" | "<" | "<=" | ">" | ">=" | "&&" | "||" | "!" | "(" | ")" | "[" | "]" | "," | "in";

/** A syntax error: what is wrong and the 0-based character position where it was found. */
export interface WhenSyntaxError {
  readonly message: string;
  readonly position: number;
}

export type WhenResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: WhenSyntaxError };

/** Longest operators first, so `<=` is not read as `<` and `=`. */
const OPERATORS: readonly WhenOperator[] = [
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "<",
  ">",
  "!",
  "(",
  ")",
  "[",
  "]",
  ",",
];

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*/;
const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?/;

export function failure(message: string, position: number): { ok: false; error: WhenSyntaxError } {
  return { ok: false, error: { message, position } };
}

/** Splits a clause into tokens, ending with an `end` token. */
export function tokenize(source: string): WhenResult<readonly WhenToken[]> {
  const tokens: WhenToken[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === " " || char === "\t" || char === "\n" || char === "\r") {
      index += 1;
      continue;
    }
    const rest = source.slice(index);
    if (char === "'" || char === '"') {
      const read = readString(source, index);
      if (!read.ok) return read;
      tokens.push({ kind: "string", value: read.value.text, position: index });
      index = read.value.end;
      continue;
    }
    const number = NUMBER.exec(rest)?.[0];
    if (number !== undefined && (char !== "-" || /[0-9]/.test(source.charAt(index + 1)))) {
      tokens.push({ kind: "number", value: Number(number), position: index });
      index += number.length;
      continue;
    }
    const word = IDENTIFIER.exec(rest)?.[0];
    if (word !== undefined) {
      if (word === "true" || word === "false") {
        tokens.push({ kind: "boolean", value: word === "true", position: index });
      } else if (word === "in") {
        tokens.push({ kind: "operator", operator: "in", position: index });
      } else {
        tokens.push({ kind: "identifier", name: word, position: index });
      }
      index += word.length;
      continue;
    }
    const operator = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (operator === undefined) return failure(`Unexpected character '${char}'`, index);
    tokens.push({ kind: "operator", operator, position: index });
    index += operator.length;
  }
  tokens.push({ kind: "end", position: source.length });
  return { ok: true, value: tokens };
}

/** A quoted string from `start` (the quote); `\\`, `\'` and `\"` escape, nothing else does. */
function readString(source: string, start: number): WhenResult<{ text: string; end: number }> {
  const quote = source.charAt(start);
  let text = "";
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === quote) return { ok: true, value: { text, end: index + 1 } };
    if (char === "\\") {
      const next = source.charAt(index + 1);
      if (next !== "\\" && next !== "'" && next !== '"') {
        return failure("Unknown escape in string (only \\\\, \\' and \\\" are allowed)", index);
      }
      text += next;
      index += 2;
      continue;
    }
    text += char;
    index += 1;
  }
  return failure("Unterminated string", start);
}
