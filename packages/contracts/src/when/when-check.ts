/**
 * Checks a manifest's when clause when a plugin loads (ADR-0025): a syntax error makes the plugin
 * `failed`; keys this fdash does not know are only reported, because they evaluate to `undefined`.
 */
import { isWhenContextKey } from "./when-keys.ts";
import type { WhenSyntaxError } from "./when-lexer.ts";
import { parseWhen, whenKeys } from "./when-parser.ts";

export type WhenCheck =
  | { readonly ok: true; readonly unknownKeys: readonly string[] }
  | { readonly ok: false; readonly error: WhenSyntaxError };

export function checkWhen(source: string): WhenCheck {
  const parsed = parseWhen(source);
  if (!parsed.ok) return parsed;
  return { ok: true, unknownKeys: whenKeys(parsed.value).filter((key) => !isWhenContextKey(key)) };
}

/** A syntax error for people: `when 'a &&' : Unexpected end of the clause at 4`. */
export function formatWhenError(source: string, error: WhenSyntaxError): string {
  return `when '${source}': ${error.message} at position ${error.position}`;
}
