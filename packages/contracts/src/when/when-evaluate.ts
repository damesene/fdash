/**
 * Evaluates a parsed when clause against context values (ADR-0025). Total: never throws, and every
 * clause yields a boolean.
 *
 * - A context value is a string, a number, a boolean or a list of them; an unknown key is
 *   `undefined`.
 * - Truthiness (a key alone, `!`, `&&`, `||`): `true`, a number other than 0, a non-empty string
 *   and a non-empty list are true; everything else (`undefined` too) is false.
 * - `==` and `!=` compare values of the same type (lists element by element); values of different
 *   types are unequal. Any comparison with `undefined` is false, `!=` included, so a clause with
 *   an unknown key never shows a command by accident.
 * - `<`, `<=`, `>`, `>=` compare two numbers or two strings; anything else is false.
 * - `x in [a, b]`: a single value is one of the list; a list value is non-empty and every element
 *   is one of the list (`targetExtensions in ['.zip']`: every target is a zip).
 */
import type { WhenComparison, WhenExpression, WhenLiteral } from "./when-parser.ts";

export type WhenValue = WhenLiteral | readonly WhenLiteral[];

/** Reads a context key; `undefined` for a key the context does not know. */
export type WhenLookup = (key: string) => WhenValue | undefined;

type Value = WhenValue | undefined;

export function evaluateWhen(expression: WhenExpression, lookup: WhenLookup): boolean {
  return truthy(valueOfNode(expression, lookup));
}

function valueOfNode(node: WhenExpression, lookup: WhenLookup): Value {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "list":
      return node.items;
    case "key":
      return lookup(node.name);
    case "not":
      return !truthy(valueOfNode(node.operand, lookup));
    case "and":
      return truthy(valueOfNode(node.left, lookup)) && truthy(valueOfNode(node.right, lookup));
    case "or":
      return truthy(valueOfNode(node.left, lookup)) || truthy(valueOfNode(node.right, lookup));
    case "in":
      return isIn(valueOfNode(node.left, lookup), node.list);
    case "compare":
      return compare(node.operator, valueOfNode(node.left, lookup), valueOfNode(node.right, lookup));
  }
}

function truthy(value: Value): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return value.length > 0;
}

function isIn(value: Value, list: readonly WhenLiteral[]): boolean {
  if (value === undefined) return false;
  if (typeof value === "object") return value.length > 0 && value.every((item) => list.includes(item));
  return list.includes(value);
}

function compare(operator: WhenComparison, left: Value, right: Value): boolean {
  if (left === undefined || right === undefined) return false;
  if (operator === "==") return equal(left, right);
  if (operator === "!=") return !equal(left, right);
  const ordered =
    (typeof left === "number" && typeof right === "number") ||
    (typeof left === "string" && typeof right === "string");
  if (!ordered) return false;
  switch (operator) {
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
  }
}

function equal(left: WhenValue, right: WhenValue): boolean {
  if (typeof left === "object" || typeof right === "object") {
    if (typeof left !== "object" || typeof right !== "object") return false;
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  return left === right;
}
