import { z } from "zod";
import { utf8Length } from "../utf8-length.ts";

/**
 * Where the user is in a viewer's page (ADR-0038): any JSON the page likes, its place and zoom say. fdash
 * keeps it with the tab and never looks into it. `null` is no state. What comes from outside goes through
 * `checkViewState`, not through this schema, which calls itself at every level.
 */
export const ViewStateSchema = z.json();
export type ViewState = z.infer<typeof ViewStateSchema>;

/** The most a state may take as JSON text in UTF-8: it is stored with the workspace on every change. */
export const VIEW_STATE_MAX_BYTES = 16 * 1024;

/** The most arrays and objects inside each other: whoever reads the state later may do it recursively. */
export const VIEW_STATE_MAX_DEPTH = 32;

export type CheckedViewState =
  { readonly ok: true; readonly state: ViewState } | { readonly ok: false; readonly problem: string };

/** An array or object of the state whose children are still to be looked at, and its copy. */
interface Level {
  readonly from: object;
  readonly to: ViewState[] | Record<string, ViewState>;
  readonly depth: number;
}

/**
 * Checks a state where it comes in (the page's own side, fdash's side of the frame, the stored workspace)
 * and copies it. It looks at no more than fits into the limits, whatever it is given: a cycle and a deep
 * nesting end at the depth, a long list at the size.
 */
export function checkViewState(value: unknown): CheckedViewState {
  const levels: Level[] = [];
  let bytes = 0;
  /** The copy of one value, its children left for later; `undefined` for what is not JSON. */
  const take = (from: unknown, depth: number): ViewState | undefined => {
    if (typeof from === "string") {
      // A text over the limit is not measured: it is over it in any encoding.
      bytes += from.length > VIEW_STATE_MAX_BYTES ? from.length : utf8Length(JSON.stringify(from));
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

  const state = take(value, 1);
  if (state === undefined) return NOT_JSON;
  for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
    const { from, to, depth } = level;
    if (depth > VIEW_STATE_MAX_DEPTH) {
      return refused(`The view state is nested more than ${VIEW_STATE_MAX_DEPTH} levels deep`);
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
      if (child === undefined) return NOT_JSON;
      if (bytes > VIEW_STATE_MAX_BYTES) break;
      // Defined, not set: `__proto__` is a name like any other in JSON.
      Object.defineProperty(to, key, { value: child, configurable: true, enumerable: true, writable: true });
    }
    if (bytes > VIEW_STATE_MAX_BYTES) break;
  }
  return bytes > VIEW_STATE_MAX_BYTES
    ? refused(`The view state has more than ${VIEW_STATE_MAX_BYTES} bytes`)
    : { ok: true, state };
}

const refused = (problem: string): CheckedViewState => ({ ok: false, problem });
const NOT_JSON = refused("The view state is not JSON");

/** An object literal, of any window: no class instance, map or date. */
function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
