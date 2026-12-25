import type { z } from "zod";
import { utf8Length } from "../utf8-length.ts";

export type JsonValue = z.infer<ReturnType<typeof z.json>>;

/** The most arrays and objects inside each other: whoever reads the value later may do it recursively. */
export const CHECKED_JSON_MAX_DEPTH = 32;

/** What a page sends that may be any JSON: its largest size as JSON text in UTF-8, and its name in a refusal. */
export interface JsonLimit {
  readonly maxBytes: number;
  /** As a sentence begins: "The view state". */
  readonly name: string;
}

export type CheckedJson =
  { readonly ok: true; readonly value: JsonValue } | { readonly ok: false; readonly problem: string };

/** An array or object of the value whose children are still to be looked at, and its copy. */
interface Level {
  readonly from: object;
  readonly to: JsonValue[] | Record<string, JsonValue>;
  readonly depth: number;
}

/**
 * Checks a value that may be any JSON where it comes in, and copies it. A schema of any JSON calls itself at
 * every level, so a page could make it fail; this does not. It looks at no more than fits into the limits,
 * whatever it is given: a cycle and a deep nesting end at the depth, a long list at the size.
 */
export function checkJson(value: unknown, { maxBytes, name }: JsonLimit): CheckedJson {
  const notJson = refused(`${name} is not JSON`);
  const levels: Level[] = [];
  let bytes = 0;
  /** The copy of one value, its children left for later; `undefined` for what is not JSON. */
  const take = (from: unknown, depth: number): JsonValue | undefined => {
    if (typeof from === "string") {
      // A text over the limit is not measured: it is over it in any encoding.
      bytes += from.length > maxBytes ? from.length : utf8Length(JSON.stringify(from));
      return from;
    }
    if (from === null || typeof from === "boolean" || (typeof from === "number" && Number.isFinite(from))) {
      bytes += JSON.stringify(from).length;
      return from;
    }
    if (typeof from !== "object" || !(Array.isArray(from) || isPlain(from))) return undefined;
    bytes += 2;
    const to: Level["to"] = Array.isArray(from) ? [] : {};
    levels.push({ from, to, depth });
    return to;
  };

  const copy = take(value, 1);
  if (copy === undefined) return notJson;
  for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
    const { from, to, depth } = level;
    if (depth > CHECKED_JSON_MAX_DEPTH) {
      return refused(`${name} is nested more than ${CHECKED_JSON_MAX_DEPTH} levels deep`);
    }
    let separator = 0;
    for (const key of Array.isArray(from) ? from.keys() : Object.keys(from)) {
      bytes += separator;
      separator = 1;
      if (typeof key === "string") {
        take(key, depth);
        bytes += 1;
      }
      const child = take((from as Record<string | number, unknown>)[key], depth + 1);
      if (child === undefined) return notJson;
      if (bytes > maxBytes) break;
      // Defined, not set: `__proto__` is a name like any other in JSON.
      Object.defineProperty(to, key, { value: child, configurable: true, enumerable: true, writable: true });
    }
    if (bytes > maxBytes) break;
  }
  return bytes > maxBytes ? refused(`${name} has more than ${maxBytes} bytes`) : { ok: true, value: copy };
}

const refused = (problem: string): CheckedJson => ({ ok: false, problem });

/** An object literal, of any window: no class instance, map or date. */
function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
