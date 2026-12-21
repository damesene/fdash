/**
 * The when-clause language (brief 8.6, ADR-0025): a tiny, safe expression language over context
 * keys that decides where a command shows. Never `eval`; parsing and evaluation are total.
 *
 * ```
 * expression := or
 * or         := and ("||" and)*
 * and        := unary ("&&" unary)*
 * unary      := "!" unary | comparison
 * comparison := operand (("==" | "!=" | "<" | "<=" | ">" | ">=") operand | "in" list)?
 * operand    := literal | identifier | list | "(" expression ")"
 * list       := "[" (literal ("," literal)*)? "]"
 * literal    := 'text' | "text" | number | true | false
 * identifier := [A-Za-z_][A-Za-z0-9_]*   (a context key)
 * ```
 *
 * Precedence from loose to tight: `||`, `&&`, `!`, comparisons; a comparison does not chain
 * (`a < b < c` is an error). Strings escape only `\\`, `\'` and `\"`. A clause has at most
 * {@link MAX_WHEN_LENGTH} characters and {@link MAX_WHEN_DEPTH} nested levels.
 */
import { failure, tokenize, type WhenOperator, type WhenResult, type WhenToken } from "./when-lexer.ts";

export type WhenLiteral = string | number | boolean;

export type WhenComparison = "==" | "!=" | "<" | "<=" | ">" | ">=";

export type WhenExpression =
  | { readonly kind: "literal"; readonly value: WhenLiteral }
  | { readonly kind: "list"; readonly items: readonly WhenLiteral[] }
  | { readonly kind: "key"; readonly name: string; readonly position: number }
  | { readonly kind: "not"; readonly operand: WhenExpression }
  | { readonly kind: "and" | "or"; readonly left: WhenExpression; readonly right: WhenExpression }
  | {
      readonly kind: "compare";
      readonly operator: WhenComparison;
      readonly left: WhenExpression;
      readonly right: WhenExpression;
    }
  | { readonly kind: "in"; readonly left: WhenExpression; readonly list: readonly WhenLiteral[] };

export const MAX_WHEN_LENGTH = 1000;
export const MAX_WHEN_DEPTH = 32;

const COMPARISONS: readonly WhenOperator[] = ["==", "!=", "<", "<=", ">", ">="];

/** Parses a clause; a syntax error names what is wrong and where (0-based character position). */
export function parseWhen(source: string): WhenResult<WhenExpression> {
  if (source.length > MAX_WHEN_LENGTH) {
    return failure(`A when clause has at most ${MAX_WHEN_LENGTH} characters`, MAX_WHEN_LENGTH);
  }
  const tokens = tokenize(source);
  if (!tokens.ok) return tokens;
  const parser = new Parser(tokens.value);
  const expression = parser.or(0);
  if (!expression.ok) return expression;
  const next = parser.peek();
  if (next.kind !== "end") return failure(`Unexpected ${describe(next)}`, next.position);
  return expression;
}

/** The context keys a clause reads, once each, in order of appearance. */
export function whenKeys(expression: WhenExpression): readonly string[] {
  const keys: string[] = [];
  const visit = (node: WhenExpression): void => {
    switch (node.kind) {
      case "key":
        if (!keys.includes(node.name)) keys.push(node.name);
        return;
      case "not":
        visit(node.operand);
        return;
      case "and":
      case "or":
      case "compare":
        visit(node.left);
        visit(node.right);
        return;
      case "in":
        visit(node.left);
        return;
      case "literal":
      case "list":
        return;
    }
  };
  visit(expression);
  return keys;
}

class Parser {
  readonly #tokens: readonly WhenToken[];
  #index = 0;

  constructor(tokens: readonly WhenToken[]) {
    this.#tokens = tokens;
  }

  peek(): WhenToken {
    // The token list always ends with `end`, and the parser never moves past it.
    return this.#tokens[this.#index] ?? { kind: "end", position: 0 };
  }

  #next(): WhenToken {
    const token = this.peek();
    if (token.kind !== "end") this.#index += 1;
    return token;
  }

  #at(operator: WhenOperator): boolean {
    const token = this.peek();
    return token.kind === "operator" && token.operator === operator;
  }

  or(depth: number): WhenResult<WhenExpression> {
    return this.#binary("||", "or", depth, (d) => this.#and(d));
  }

  #and(depth: number): WhenResult<WhenExpression> {
    return this.#binary("&&", "and", depth, (d) => this.#unary(d));
  }

  #binary(
    operator: "&&" | "||",
    kind: "and" | "or",
    depth: number,
    operand: (depth: number) => WhenResult<WhenExpression>,
  ): WhenResult<WhenExpression> {
    let left = operand(depth);
    while (left.ok && this.#at(operator)) {
      this.#next();
      const right = operand(depth);
      if (!right.ok) return right;
      left = { ok: true, value: { kind, left: left.value, right: right.value } };
    }
    return left;
  }

  #unary(depth: number): WhenResult<WhenExpression> {
    if (depth > MAX_WHEN_DEPTH) {
      return failure(`A when clause nests at most ${MAX_WHEN_DEPTH} levels`, this.peek().position);
    }
    if (this.#at("!")) {
      this.#next();
      const operand = this.#unary(depth + 1);
      return operand.ok ? { ok: true, value: { kind: "not", operand: operand.value } } : operand;
    }
    return this.#comparison(depth);
  }

  #comparison(depth: number): WhenResult<WhenExpression> {
    const left = this.#operand(depth);
    if (!left.ok) return left;
    const token = this.peek();
    if (token.kind !== "operator") return left;
    if (token.operator === "in") {
      this.#next();
      if (!this.#at("[")) return failure("Expected a list after 'in'", this.peek().position);
      const list = this.#list();
      return list.ok ? { ok: true, value: { kind: "in", left: left.value, list: list.value } } : list;
    }
    if (!COMPARISONS.includes(token.operator)) return left;
    this.#next();
    const right = this.#operand(depth);
    if (!right.ok) return right;
    const after = this.peek();
    if (after.kind === "operator" && (COMPARISONS.includes(after.operator) || after.operator === "in")) {
      return failure("Comparisons do not chain; use '&&' or parentheses", after.position);
    }
    const operator = token.operator as WhenComparison;
    return { ok: true, value: { kind: "compare", operator, left: left.value, right: right.value } };
  }

  #operand(depth: number): WhenResult<WhenExpression> {
    const token = this.peek();
    switch (token.kind) {
      case "string":
      case "number":
      case "boolean":
        this.#next();
        return { ok: true, value: { kind: "literal", value: token.value } };
      case "identifier":
        this.#next();
        return { ok: true, value: { kind: "key", name: token.name, position: token.position } };
      case "operator":
        if (token.operator === "[") {
          const list = this.#list();
          return list.ok ? { ok: true, value: { kind: "list", items: list.value } } : list;
        }
        if (token.operator === "(") {
          this.#next();
          const inner = this.or(depth + 1);
          if (!inner.ok) return inner;
          if (!this.#at(")")) return failure("Expected ')'", this.peek().position);
          this.#next();
          return inner;
        }
        return failure(`Unexpected ${describe(token)}`, token.position);
      case "end":
        return failure("Unexpected end of the clause", token.position);
    }
  }

  /** `[` literal, ... `]`; only literals, so a list is a constant. */
  #list(): WhenResult<readonly WhenLiteral[]> {
    this.#next();
    const items: WhenLiteral[] = [];
    if (this.#at("]")) {
      this.#next();
      return { ok: true, value: items };
    }
    for (;;) {
      const token = this.#next();
      if (token.kind !== "string" && token.kind !== "number" && token.kind !== "boolean") {
        return failure("A list holds only strings, numbers and booleans", token.position);
      }
      items.push(token.value);
      if (this.#at("]")) {
        this.#next();
        return { ok: true, value: items };
      }
      if (!this.#at(",")) return failure("Expected ',' or ']'", this.peek().position);
      this.#next();
    }
  }
}

function describe(token: WhenToken): string {
  switch (token.kind) {
    case "identifier":
      return `'${token.name}'`;
    case "operator":
      return `'${token.operator}'`;
    case "end":
      return "end of the clause";
    case "string":
      return "string";
    case "number":
    case "boolean":
      return `'${String(token.value)}'`;
  }
}
